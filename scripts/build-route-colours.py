#!/usr/bin/env python3
"""Build public/rail/<region>-routes.json: coloured route lines for Live map.

Source: OpenStreetMap route relations (type=route, route=train/light_rail/
subway/tram) fetched from Overpass per state into /tmp/route-colours/.
Each relation's colour tag is normalised to the app's line colours.
Geometry is simplified, split into segments, and segments shared by
several lines are offset sideways per colour so shared corridors show
every line's colour side by side instead of painting over each other.

Re-run: python3 scripts/build-route-colours.py [--fetch]
"""
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request

CACHE = '/tmp/route-colours'
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'rail')

BOXES = {
    'vic': (-39.2, 141.0, -33.9, 150.0),
    'nsw': (-37.6, 140.9, -28.1, 153.7),
    'qld': (-28.4, 152.3, -26.0, 153.7),
    'sa': (-35.4, 138.3, -34.5, 138.9),
    'wa': (-33.6, 115.5, -31.3, 116.3),
    'act': (-35.6, 148.9, -35.0, 149.4),
}

# Same region boxes as RAIL_REGIONS in src/components/LiveTrains.tsx.
REGIONS = [
    ('melbourne', -38.6, 144.4, -37.4, 145.6), ('sydney', -34.2, 150.6, -33.4, 151.4),
    ('brisbane', -28.0, 152.7, -27.0, 153.4), ('perth', -32.7, 115.6, -31.4, 116.2),
    ('adelaide', -35.3, 138.4, -34.6, 138.8), ('canberra', -35.5, 149.0, -35.1, 149.3),
    ('goldcoast', -28.3, 153.3, -27.7, 153.6), ('newcastle', -33.1, 151.5, -32.7, 151.9),
    ('hobart', -43.0, 147.2, -42.7, 147.5), ('darwin', -12.6, 130.8, -12.3, 131.1),
    ('wollongong', -34.90, 150.55, -34.10, 151.05),
    ('bluemountains', -33.85, 150.05, -33.35, 150.65),
    ('centralcoast', -33.55, 151.15, -32.85, 151.65),
    ('southernhighlands', -35.35, 149.05, -34.25, 150.45),
    ('hunter', -32.75, 150.85, -31.95, 151.85),
    ('sunshinecoast', -27.15, 152.85, -26.15, 153.15),
    ('ipswichwest', -27.75, 152.35, -27.45, 152.75),
    ('geelong', -38.35, 144.20, -37.95, 144.65),
    ('gippsland', -38.35, 145.45, -37.75, 147.75),
    ('ballarat', -37.85, 142.85, -37.15, 144.45),
    ('bendigo', -37.05, 143.45, -35.25, 144.85),
    ('seymour', -37.45, 144.95, -35.95, 147.00),
    ('warnambool', -38.45, 142.35, -38.05, 144.35),
    ('bunbury', -33.45, 115.55, -32.45, 115.95),
]

KEEP_NETWORKS = {
    'PTV - Metropolitan Trains', 'PTV - Regional Trains', 'V/Line',
    'Sydney Trains', 'NSW TrainLink', 'Sydney Metro', 'Translink',
    'Adelaide Metro', 'Transperth', 'Canberra Metro', 'Puffing Billy Railway',
}

# Normalise OSM colour variants to the app's pin colours.
NORMALISE = {
    '#34ace1': '#279fd5', '#ffbe00': '#ffc72c', '#be1014': '#ce0e2d',
    '#95979a': '#8a7d6b', '#0072ce': '#8a7d6b', '#783d1d': '#7c3e21',
}


def fetch():
    os.makedirs(CACHE, exist_ok=True)
    for name, (s, w, n, e) in BOXES.items():
        path = os.path.join(CACHE, f'{name}.json')
        if os.path.exists(path):
            continue
        q = (f'[out:json][timeout:180];'
             f'relation["type"="route"]["route"~"^(train|light_rail|subway|tram)$"]'
             f'({s},{w},{n},{e});out geom;')
        req = urllib.request.Request(
            'https://overpass-api.de/api/interpreter',
            data=urllib.parse.urlencode({'data': q}).encode(),
            headers={'User-Agent': 'TRNSPTTR route colours (gordonwilliams/trnspttr)'})
        with urllib.request.urlopen(req, timeout=240) as r:
            data = r.read()
        open(path, 'wb').write(data)
        print(name, len(data) // 1024, 'KB')
        time.sleep(3)


def relation_colour(tags):
    network = tags.get('network')
    name = tags.get('name') or ''
    if network == 'Canberra Metro':
        return '#e31837'
    if network == 'Puffing Billy Railway':
        return '#1d7a3a'
    colour = (tags.get('colour') or '').strip().lower()
    if colour in NORMALISE:
        colour = NORMALISE[colour]
    if len(colour) == 7 and colour.startswith('#') and colour != '#000000':
        return colour
    return None


def simplify(points, tol=0.00018):
    """Douglas-Peucker in degree space (tol ~18 m)."""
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
    relations = {}
    for name in BOXES:
        with open(os.path.join(CACHE, f'{name}.json')) as f:
            for e in json.load(f)['elements']:
                relations[e['id']] = e

    # segment key -> {colours, endpoints}
    segments = {}
    used = 0
    for e in relations.values():
        tags = e.get('tags', {})
        if tags.get('network') not in KEEP_NETWORKS:
            continue
        rname = tags.get('name') or ''
        if any(x in rname for x in ('Master', 'Depot', 'Showgrounds Express')):
            continue
        colour = relation_colour(tags)
        if not colour:
            continue
        used += 1
        for m in e.get('members', []):
            if m.get('type') != 'way' or 'geometry' not in m:
                continue
            pts = [(g['lat'], g['lon']) for g in m['geometry']]
            pts = simplify(pts)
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
    print(f'{used} relations, {len(segments)} segments')

    for region, s, w, n, e_ in REGIONS:
        by_colour = {}
        for seg in segments.values():
            (lat1, lng1), (lat2, lng2) = seg['ends']
            mid_lat, mid_lng = (lat1 + lat2) / 2, (lng1 + lng2) / 2
            if not (s - 0.02 <= mid_lat <= n + 0.02 and w - 0.02 <= mid_lng <= e_ + 0.02):
                continue
            colours = sorted(seg['colours'])
            # Perpendicular offset so shared corridors show each colour.
            kx = 111320 * math.cos(math.radians(mid_lat))
            dx, dy = (lng2 - lng1) * kx, (lat2 - lat1) * 111320
            length = math.hypot(dx, dy) or 1
            px, py = -dy / length, dx / length  # unit perpendicular, metres
            for i, colour in enumerate(colours):
                off = (i - (len(colours) - 1) / 2) * 4.0
                dlat = py * off / 111320
                dlng = px * off / kx
                by_colour.setdefault(colour, []).append([
                    round(lat1 + dlat, 5), round(lng1 + dlng, 5),
                    round(lat2 + dlat, 5), round(lng2 + dlng, 5),
                ])
        if not by_colour:
            continue
        path = os.path.join(OUT, f'{region}-routes.json')
        with open(path, 'w') as f:
            json.dump({'colours': by_colour}, f, separators=(',', ':'))
        total = sum(len(v) for v in by_colour.values())
        print(region, len(by_colour), 'colours', total, 'segments',
              os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
