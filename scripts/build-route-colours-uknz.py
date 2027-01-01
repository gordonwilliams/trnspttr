#!/usr/bin/env python3
"""Build public/rail/<region>-routes.json for NZ + UK Live map coloured lines.

Same approach as build-route-colours.py (AU): OpenStreetMap route relations
from Overpass, cached in /tmp/route-colours-uknz/, geometry simplified,
shared segments offset per colour. Colours are mapped to the app's pin
colours in src/lib/lineColours.ts (NZ GTFS colours; UK operator/Tube
colours) by operator/network/name, preferring those over raw OSM colour
tags so lines match the train pins. Relations we cannot colour sensibly
are skipped rather than painted wrong.

Fetch (sequential, cached): python3 scripts/build-route-colours-uknz.py --fetch
Build:                      python3 scripts/build-route-colours-uknz.py
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

CACHE = '/tmp/route-colours-uknz'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'rail')

# Fetch boxes = output regions. Keep in sync with ROUTE_ONLY_REGIONS in
# src/components/LiveTrains.tsx.
REGIONS = [
    ('nz-auckland', -37.85, 174.35, -36.55, 175.35),
    ('nz-wellington', -41.65, 174.65, -40.55, 175.70),
    ('nz-christchurch', -43.80, 172.25, -43.30, 172.90),
    ('nz-dunedin', -46.00, 170.30, -45.60, 170.80),
    ('uk-london-west-north', 51.48, -0.65, 51.75, -0.05),
    ('uk-london-west-south', 51.25, -0.65, 51.55, -0.05),
    ('uk-london-east', 51.25, -0.15, 51.75, 0.35),
    ('uk-southeast', 50.65, -1.85, 51.30, 1.45),
    ('uk-southwest', 49.95, -5.75, 51.75, -1.80),
    ('uk-eastanglia', 51.70, -0.70, 52.95, 1.80),
    ('uk-midlands-west-north', 52.60, -2.80, 53.35, -1.45),
    ('uk-midlands-west-south', 51.95, -2.80, 52.70, -1.45),
    ('uk-midlands-east', 51.95, -1.55, 53.35, -0.10),
    ('uk-northwest-southwest', 53.10, -3.30, 53.95, -2.55),
    ('uk-northwest-southeast', 53.10, -2.65, 53.95, -1.95),
    ('uk-northwest-north', 53.85, -3.30, 54.95, -1.95),
    ('uk-yorkshire', 53.35, -2.20, 54.55, -0.90),
    ('uk-northeast', 54.45, -2.20, 55.85, -0.90),
    ('uk-wales', 51.35, -5.35, 53.45, -2.65),
    ('uk-scotland-central-west', 54.95, -5.15, 56.75, -3.75),
    ('uk-scotland-central-east', 54.95, -3.85, 56.75, -2.40),
    ('uk-scotland-north', 56.55, -6.05, 58.75, -1.95),
]

HERITAGE_GREEN = '#1d7a3a'

NZ_BY_NAME = [
    ('East West', '#97c93d'), ('Onehunga', '#00aeef'), ('South City', '#d52923'),
    ('Te Huia', '#111111'), ('Kapiti', '#d4d110'), ('Kāpiti', '#d4d110'),
    ('Johnsonville', '#42c3dc'), ('Melling', '#ffab2f'),
    ('Hutt Valley', '#ffab2f'), ('Wairarapa', '#feca0a'),
]
NZ_HERITAGE = ('Northern Explorer', 'Capital Connection', 'Coastal Pacific',
               'TranzAlpine', 'Glenbrook', 'Dunedin Railways', 'Inlander',
               'Seasider', 'Victorian', 'Twilight')

TUBE = {
    'Bakerloo': '#b36305', 'Central': '#e32017', 'Circle': '#ffd300',
    'District': '#00782a', 'Hammersmith & City': '#f3a9bb',
    'Jubilee': '#a0a5a9', 'Metropolitan': '#9b0056', 'Northern': '#000000',
    'Piccadilly': '#003688', 'Victoria': '#0098d8',
    'Waterloo & City': '#95cdba',
}

# Operator tag -> pin colour from lineColours.ts UK map.
UK_OPERATOR = {
    'Avanti West Coast': '#004354', 'c2c': '#b7007c',
    'Caledonian Sleeper': '#1d2d50', 'Chiltern Railways': '#00bfff',
    'CrossCountry': '#660f33', 'East Midlands Railway': '#713563',
    'Eurostar International Ltd': '#00005f', 'Gatwick Express': '#eb1e2d',
    'Grand Central': '#1d1d1b', 'Great Western Railway': '#0a493e',
    'First Great Western': '#0a493e', 'Greater Anglia': '#d70428',
    'Abellio Greater Anglia': '#d70428', 'Heathrow Express': '#532e63',
    'Hull Trains': '#aa0061', 'Island Line Trains': '#1e90ff',
    'London North Eastern Railway': '#ce0e2d', 'LNER': '#ce0e2d',
    'London Northwestern Railway': '#00bf6f', 'Lumo': '#2b388f',
    'Merseyrail': '#f7c600', 'Northern': '#262262',
    'Northern Trains': '#262262', 'Northern Rail': '#262262',
    'Arriva Trains North': '#262262', 'Arriva Rail North': '#262262',
    'ScotRail': '#1e3888', 'South Western Railway': '#24398e',
    'Southeastern': '#00afe8', 'Southern': '#8cc63e',
    'Transpennine Express': '#09a4d8', 'TransPennine Express': '#09a4d8',
    'Transport for Wales': '#ff0000', 'Trafnidiaeth Cymru': '#ff0000',
    'West Midlands Railway': '#ff8300',
    'GTS Rail Operations': '#6950a1',  # Elizabeth line operator
}

UK_NETWORK = {
    'Docklands Light Railway': '#00afad', 'London Trams': '#00a651',
    'Manchester Metrolink': '#ffdd00', 'Metrolink': '#ffdd00',
    'Tyne and Wear Metro': '#fab72c', 'West Midland Metro': '#0075c9',
    'NET': '#00594f', 'Travel South Yorkshire': '#0072bc',
    'Merseyrail': '#f7c600', 'Eurostar': '#00005f',
    'Isle of Wight': '#1e90ff',
}

HERITAGE_WORDS = ('Heritage', 'Steam Railway', 'Vintage Railway',
                  'Preservation', 'Narrow Gauge', 'Light Railway',
                  'Miniature Railway', 'Railway Museum')
HERITAGE_OPERATORS = {
    'West Somerset Railway', 'Gwili Railway', 'Severn Valley Railway',
    'Bluebell Railway', 'North Yorkshire Moors Railway',
    'Keighley and Worth Valley Railway', 'East Lancashire Railway',
    'Ffestiniog Railway', 'Welsh Highland Railway', 'Swanage Railway',
    'Great Central Railway', 'Romney, Hythe and Dymchurch Railway',
    'Snowdon Mountain Railway', 'Talyllyn Railway', 'Jacobite',
}

NAMED_COLOURS = {
    'red': '#e32017', 'blue': '#003688', 'green': '#00782a',
    'orange': '#ee7c0e', 'yellow': '#ffd300', 'purple': '#6950a1',
    'cyan': '#00afad', 'maroon': '#660f33', 'darkblue': '#003688',
    'lightblue': '#0098d8', 'pink': '#f3a9bb', 'brown': '#b36305',
    'grey': '#a0a5a9', 'gray': '#a0a5a9', 'black': '#000000',
}


FETCH_BOXES = [
    ('nz-auckland', -37.85, 174.35, -36.55, 175.35),
    ('nz-wellington', -41.65, 174.65, -40.55, 175.70),
    ('nz-christchurch', -43.80, 172.25, -43.30, 172.90),
    ('nz-dunedin', -46.00, 170.30, -45.60, 170.80),
    ('uk-london', 51.25, -0.65, 51.75, 0.35),
    ('uk-southeast', 50.65, -1.85, 51.30, 1.45),
    ('uk-southwest', 49.95, -5.75, 51.75, -1.80),
    ('uk-eastanglia', 51.70, -0.70, 52.95, 1.80),
    ('uk-midlands', 51.95, -2.80, 53.35, -0.10),
    ('uk-northwest', 53.10, -3.30, 54.95, -1.95),
    ('uk-yorkshire-northeast', 53.35, -2.20, 55.85, -0.90),
    ('uk-wales', 51.35, -5.35, 53.45, -2.65),
    ('uk-scotland-central', 54.95, -5.15, 56.75, -2.40),
    ('uk-scotland-north', 56.55, -6.05, 58.75, -1.95),
]


def fetch():
    os.makedirs(CACHE, exist_ok=True)
    for name, s, w, n, e in FETCH_BOXES:
        path = os.path.join(CACHE, f'{name}.json')
        if os.path.exists(path) and os.path.getsize(path) > 1000:
            continue
        q = (f'[out:json][timeout:300];'
             f'relation["type"="route"]["route"~"^(train|light_rail|subway|tram)$"]'
             f'({s},{w},{n},{e});out geom;')
        req = urllib.request.Request(
            'https://overpass-api.de/api/interpreter',
            data=urllib.parse.urlencode({'data': q}).encode(),
            headers={'User-Agent': 'TRNSPTTR route colours (gordonwilliams/trnspttr)'})
        with urllib.request.urlopen(req, timeout=360) as r:
            data = r.read()
        json.loads(data)
        open(path, 'wb').write(data)
        print(name, len(data) // 1024, 'KB', flush=True)
        time.sleep(5)


def tag_colour(tags):
    colour = (tags.get('colour') or '').strip().lower()
    if colour in NAMED_COLOURS:
        return NAMED_COLOURS[colour]
    if len(colour) == 7 and colour.startswith('#'):
        try:
            int(colour[1:], 16)
            return colour
        except ValueError:
            return None
    return None


def nz_colour(tags):
    name = tags.get('name') or ''
    if tags.get('route') == 'tram':
        return None  # museum/heritage tram loops, not Live lines
    for key, colour in NZ_BY_NAME:
        if key in name:
            return colour
    if any(x in name for x in NZ_HERITAGE) or tags.get('operator') == 'Dunedin Railways':
        return HERITAGE_GREEN
    return None


def uk_colour(tags):
    name = tags.get('name') or ''
    network = tags.get('network') or ''
    operator = tags.get('operator') or ''
    route = tags.get('route') or ''
    if network == 'London Underground' or operator == 'Transport for London':
        for line, colour in TUBE.items():
            if name.startswith(line):
                return colour
        if 'Elizabeth line' in name:
            return '#6950a1'
        # London Overground named lines (Weaver, Lioness, Mildmay, …)
        return '#ee7c0e'
    if operator == 'Greater Thameslink Railway':
        if name.startswith('Thameslink'):
            return '#ff5aa4'
        if name.startswith('Great Northern'):
            return '#0099d8'
        if 'Gatwick' in name:
            return '#eb1e2d'
        if name.startswith('Southern'):
            return '#8cc63e'
        return '#ff5aa4'
    if operator == 'West Midlands Trains':
        return '#00bf6f' if name.startswith('LNWR') else '#ff8300'
    if operator == 'London Midland':
        return '#00bf6f'
    if operator in UK_OPERATOR:
        return UK_OPERATOR[operator]
    if network in UK_NETWORK:
        return UK_NETWORK[network]
    if 'Edinburgh Trams' in name:
        return '#c8102e'
    # Name-prefixed services whose operator tag is missing/other.
    for prefix, colour in (('CrossCountry:', '#660f33'),
                           ('East Midlands:', '#713563'),
                           ('Southern:', '#8cc63e'), ('Thameslink:', '#ff5aa4'),
                           ('North Transpennine:', '#09a4d8'),
                           ('Blackpool Tramway', '#00a651'),
                           ('Subway Inner', '#f68b1f'), ('Subway Outer', '#f68b1f')):
        if name.startswith(prefix):
            return colour
    if operator in HERITAGE_OPERATORS or network == 'Heritage UK':
        return HERITAGE_GREEN
    if any(w in name for w in ('Ffestiniog', 'Welsh Highland', 'Jacobite',
                               'Severn Valley', 'West Somerset Railway',
                               'Churnet Valley', 'Epping Ongar', 'Ravenglass',
                               'Dalegarth', 'Bristol Harbour', 'Crich',
                               'Lakeside & Haverthwaite', 'Seaton Tramway',
                               'Volks Electric', 'Whistlestop', 'Gwili',
                               'Rheilffordd')):
        return HERITAGE_GREEN
    if route in ('tram', 'light_rail'):
        return tag_colour(tags)
    if any(w in name or w in operator for w in HERITAGE_WORDS):
        return HERITAGE_GREEN
    return None


def simplify(points, tol):
    """Douglas-Peucker in degree space."""
    if len(points) <= 2:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-12
        worst, worst_i = tol, -1
        for i in range(a + 1, b):
            px, py = points[i]
            dist = abs(dy * px - dx * py + bx * ay - by * ax) / norm
            if dist > worst:
                worst, worst_i = dist, i
        if worst_i > 0:
            keep[worst_i] = True
            stack.append((a, worst_i))
            stack.append((worst_i, b))
    return [p for p, k in zip(points, keep) if k]


def main():
    if '--fetch' in sys.argv:
        fetch()
    # UK network is far denser than AU; ~28 m tolerance keeps region
    # files lazy-loadable (AU uses ~18 m); dense regions are also
    # split into sub-boxes. NZ keeps AU tolerance.
    tol = float(os.environ.get('ROUTE_TOL_UK', '0.00055'))
    relations = {}
    for name, *_ in FETCH_BOXES:
        with open(os.path.join(CACHE, f'{name}.json')) as f:
            for e in json.load(f)['elements']:
                relations[e['id']] = e

    segments = {}
    used = skipped = 0
    skipped_names = []
    for e in relations.values():
        tags = e.get('tags', {})
        # NZ relations sit at positive longitudes; UK at ~0.
        sample_lng = None
        for m in e.get('members', []):
            if m.get('geometry'):
                sample_lng = m['geometry'][0]['lon']
                break
        is_nz = sample_lng is not None and sample_lng > 100
        colour = nz_colour(tags) if is_nz else uk_colour(tags)
        if not colour:
            skipped += 1
            skipped_names.append(tags.get('name'))
            continue
        used += 1
        for m in e.get('members', []):
            if m.get('type') != 'way' or 'geometry' not in m:
                continue
            pts = [(g['lat'], g['lon']) for g in m['geometry']]
            pts = simplify(pts, 0.00018 if is_nz else tol)
            for a, b in zip(pts, pts[1:]):
                if a == b:
                    continue
                ka = (round(a[0], 5), round(a[1], 5))
                kb = (round(b[0], 5), round(b[1], 5))
                if ka == kb:
                    continue
                key = (ka, kb) if ka < kb else (kb, ka)
                seg = segments.setdefault(key, {'colours': set(), 'ends': key})
                seg['colours'].add(colour)
    print(f'{used} relations coloured, {skipped} skipped, '
          f'{len(segments)} segments')
    if '--verbose' in sys.argv:
        for n in sorted(set(x for x in skipped_names if x)):
            print('  skipped:', n)

    for region, s, w, n, e_ in REGIONS:
        by_colour = {}
        for seg in segments.values():
            (lat1, lng1), (lat2, lng2) = seg['ends']
            mid_lat, mid_lng = (lat1 + lat2) / 2, (lng1 + lng2) / 2
            if not (s - 0.02 <= mid_lat <= n + 0.02 and w - 0.02 <= mid_lng <= e_ + 0.02):
                continue
            colours = sorted(seg['colours'])
            kx = 111320 * math.cos(math.radians(mid_lat))
            dx, dy = (lng2 - lng1) * kx, (lat2 - lat1) * 111320
            length = math.hypot(dx, dy) or 1
            px, py = -dy / length, dx / length
            for i, colour in enumerate(colours):
                off = (i - (len(colours) - 1) / 2) * 4.0
                dlat = py * off / 111320
                dlng = px * off / kx
                by_colour.setdefault(colour, []).append([
                    round(lat1 + dlat, 5), round(lng1 + dlng, 5),
                    round(lat2 + dlat, 5), round(lng2 + dlng, 5),
                ])
        if not by_colour:
            print(region, 'EMPTY')
            continue
        path = os.path.join(OUT, f'{region}-routes.json')
        with open(path, 'w') as f:
            json.dump({'colours': by_colour}, f, separators=(',', ':'))
        total = sum(len(v) for v in by_colour.values())
        print(region, len(by_colour), 'colours', total, 'segments',
              os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
