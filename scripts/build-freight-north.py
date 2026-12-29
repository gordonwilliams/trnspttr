#!/usr/bin/env python3
"""Build Sydney-Brisbane + Hunter Valley freight corridor data.

Source: ARTC Master Train Plan, effective 15 November 2026
(https://www.artc.com.au/customers/operations/mtp/). Download the
section PDFs (curl with a browser UA; retry, the site is flaky) into a
directory as NSWQLD-001.pdf etc, then:
  python3 scripts/build-freight-north.py [pdf-dir]
  python3 scripts/build-freight-line.py sydney-brisbane
  python3 scripts/build-freight-line.py hunter-valley
  python3 scripts/build-freight-line.py hunter-moree
Parsed section data is saved to scripts/freight-data/nswqld-*.json and
nswhvr-*.json. Outputs (before build-freight-line embeds the polyline):
  public/freight-sydney-brisbane.json  "Sydney-Brisbane"
  public/freight-hunter-valley.json    "Hunter Valley (Kooragang-Gulgong-Parkes)"
  public/freight-hunter-moree.json     "Hunter Valley (Muswellbrook-Moree)"

Sections / stitching (legs joined by train number + boundary timing
point continuity, as in build-freight-sydney-melbourne.py):
  Sydney-Brisbane northbound NSWQLD-001 (Islington Jct-Telegraph Point)
    -> NSWQLD-400 (Telegraph Point-Acacia Ridge/Roma St); southbound
    NSWQLD-500 -> NSWQLD-200. Only paths crossing Telegraph Point are
    kept, so Newcastle-area local/coal workings in 001/200 (which are
    also in the Hunter corridors) are not duplicated here. The MTP
    extent is Islington Junction (Newcastle), not Sydney CBD/Botany,
    and Acacia Ridge / Bromelton Intermodal Siding, not Roma St
    (no freight paths are timed to Roma St).
  Hunter Valley westbound NSWHVR-001 (Kooragang-Muswellbrook-Gulgong)
    -> NSWHVR-600 (Gulgong-Dubbo-Narromine-Goobang Jct/Parkes);
    eastbound NSWHVR-700 -> NSWHVR-200. NSWHVR-600/700 contain no
    Werris Creek-Gulgong times at all, so that leg is not modelled.
  Muswellbrook-Moree northbound NSWHVR-400, southbound NSWHVR-500.
Passenger trains excluded. Short local workings are dropped: a path
is kept only if its first-to-last timing points are >= 30 km apart
(straight line), which drops Kooragang-Maitland/Thornton coal
staging paths, Troy Jct-Dubbo and Goonumbla/South West Jct-Goobang
Jct terminal approaches, while keeping mine-branch coal paths
(Kooragang-Whittingham and beyond) and Dubbo-Narromine workings.
Mine/branch terminal rows are aliased to their main-line junction
(e.g. Ulan Colliery -> Ulan, Narrabri -> Narrabri Junction), so pins
end at the junction rather than travelling up the branch.

Timezone: NSWQLD section times are printed in NSW time (AEDT in
November) for the whole section, including Acacia Ridge/Bromelton.
Evidence: intervals across the NSW/QLD border (Loadstone-Glenapp-
Tamrookum) are smooth and monotonic in both directions; treating
Queensland points as AEST (+60 to convert) would make southbound
Glenapp fall after Loadstone. So no conversion is applied and stops
are minutes since midnight Melbourne/NSW time on the start day (may
exceed 1440 overnight), matching the other corridors. Hunter Valley
is all NSW. Note the app compares against Melbourne local time
year-round, as with the existing corridors.

Coordinates are OpenStreetMap station/junction/locality points
checked 2026-12-29; loops and junctions without an OSM node are
approximated at their locality, and build-freight-line.py projects
each point onto the nearest track segment.
"""
import json
import math
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'scripts', 'freight-data')
PDF_DIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/mtpnorth'

BRISBANE_POINTS = {
    'Islington Junction': [-32.91405, 151.74360],
    'Waratah': [-32.90237, 151.73121],
    'Hexham': [-32.82905, 151.68424],
    'Thornton': [-32.78352, 151.63975],
    'Maitland': [-32.73803, 151.55213],
    'Dungog': [-32.40238, 151.75935],
    'Stroud Road': [-32.34528, 151.92972],
    'Gloucester': [-32.00467, 151.96697],
    'Mount George': [-31.88599, 152.18664],
    'Wingham': [-31.86803, 152.36719],
    'Taree': [-31.90628, 152.45713],
    'Kendall': [-31.63536, 152.70644],
    'Wauchope': [-31.45600, 152.73658],
    'Telegraph Point': [-31.32110, 152.80117],
    'Kempsey': [-31.07681, 152.83288],
    'Macksville': [-30.70946, 152.91318],
    'Nambucca Heads': [-30.62912, 152.97749],
    'Urunga': [-30.49903, 153.01865],
    'Coffs Harbour': [-30.30613, 153.13779],
    'Glenreagh': [-30.04951, 152.98677],
    'Kungala': [-29.94833, 153.01778],
    'Grafton': [-29.70362, 152.94168],
    'Lawrence Road': [-29.39833, 153.01778],
    'Rappville': [-29.08535, 152.95211],
    'Casino': [-28.86118, 153.03811],
    'Kyogle': [-28.62018, 153.00123],
    'Loadstone': [-28.39212, 152.97999],
    'Glenapp': [-28.24789, 152.88655],
    'Tamrookum': [-28.05963, 152.91532],
    'Bromelton Intermodal Siding': [-28.01563, 152.92653],
    'Bromelton': [-27.93842, 152.92259],
    'Greenbank': [-27.71000, 152.99000],
    'Acacia Ridge': [-27.57758, 153.03049],
}
BRISBANE_ALIASES = {
    'Dungog South': 'Dungog', 'Dungog North': 'Dungog',
    'Grafton City': 'Grafton', 'Grafton Yard': 'Grafton',
    'Kyogle Loop': 'Kyogle',
    'Bromelton Intermodal Sid': 'Bromelton Intermodal Siding',
}

HUNTER_POINTS = {
    'Kooragang': [-32.86800, 151.72800],
    'Sandgate': [-32.87214, 151.70273],
    'Thornton': [-32.78352, 151.63975],
    'Maitland': [-32.73803, 151.55213],
    'Branxton': [-32.66221, 151.34570],
    'Whittingham': [-32.60680, 151.20120],
    'Singleton': [-32.57195, 151.16561],
    'Camberwell Junction': [-32.49633, 151.13688],
    'Mt Owen': [-32.45759, 151.09491],
    'Ravensworth Junction': [-32.44652, 151.05978],
    'Newdell Junction': [-32.41898, 151.04683],
    'Drayton Junction': [-32.34898, 150.99241],
    'Antiene': [-32.33831, 150.98437],
    'Muswellbrook': [-32.26751, 150.89057],
    'Bengalla Junction': [-32.29000, 150.83000],
    'Mangoola Mine Junction': [-32.33180, 150.71790],
    'Sandy Hollow': [-32.34012, 150.56887],
    'Baerami': [-32.38701, 150.46819],
    'Bylong': [-32.41672, 150.11484],
    'Wollar': [-32.37067, 149.98373],
    'Wilpinjong Junction': [-32.32744, 149.87934],
    'Ulan': [-32.28054, 149.74265],
    'Gulgong': [-32.35655, 149.54185],
    'Dunedoo': [-32.01822, 149.39215],
    'Merrygoen': [-31.82650, 149.23181],
    'Elong Elong': [-32.11111, 149.03664],
    'Troy Jct': [-32.21107, 148.61902],
    'Dubbo': [-32.24503, 148.60817],
    'Minore': [-32.24850, 148.45120],
    'Narromine': [-32.23296, 148.23952],
    'Narwonah': [-32.30844, 148.19033],
    'Timjelly': [-32.40706, 148.14314],
    'Peak Hill South': [-32.73265, 148.18397],
    'Goonumbla': [-32.94650, 148.16468],
    'Nanardine': [-33.06500, 148.11778],
    'Goobang Jct': [-33.13753, 148.13944],
}
HUNTER_ALIASES = {
    'Kooragang Departure': 'Kooragang',
    'Kooragang North Fork': 'Kooragang',
    'Kooragang Coal Unloader': 'Kooragang',
    'Port Waratah Yard Depart': 'Kooragang',
    'Bengalla': 'Bengalla Junction',
    'Mangoola': 'Mangoola Mine Junction',
    'Wollar Crossing Loop': 'Wollar',
    'Wilpinjong': 'Wilpinjong Junction',
    'Moolarben Junction': 'Ulan',
    'Ulan Colliery': 'Ulan',
    'North West Junction': 'Goobang Jct',
    'South West Junction': 'Goobang Jct',
}

MOREE_POINTS = {
    'Muswellbrook': [-32.26751, 150.89057],
    'Aberdeen': [-32.16686, 150.89196],
    'Scone': [-32.04688, 150.86700],
    'Murrurundi': [-31.76837, 150.83941],
    'Willow Tree': [-31.65016, 150.72610],
    'Quirindi': [-31.50527, 150.68104],
    'Werris Creek': [-31.34952, 150.64638],
    'Gunnedah': [-30.97920, 150.24794],
    'Boggabri': [-30.70358, 150.04002],
    'Boggabri Coal Loader Junction': [-30.64676, 149.98561],
    'Narrabri Coal Junction': [-30.50500, 149.90800],
    'Narrabri Junction': [-30.34643, 149.76410],
    'Bellata': [-29.91838, 149.79057],
    'Moree Wheat Sidings': [-29.49926, 149.85327],
    'Moree': [-29.47338, 149.84823],
}
MOREE_ALIASES = {
    'Gunnedah Loop': 'Gunnedah',
    'Gunnedah Colliery Juncti': 'Gunnedah',
    'Boggabri Coal Loader Jun': 'Boggabri Coal Loader Junction',
    'Boggabri Maules Creek Br': 'Boggabri Coal Loader Junction',
    'Narrabri': 'Narrabri Junction',
}

OPERATORS = {
    'PNT': 'Pacific National', 'PNB': 'Pacific National',
    'PNC': 'Pacific National', 'SCT': 'SCT Logistics',
    'GWI': 'Aurizon', 'AUR': 'Aurizon', 'QUB': 'Qube', 'SSR': 'SSR',
    'CLK': 'NSW TrainLink', 'CTYR': 'Sydney Trains',
    'GSR': 'Journey Beyond',
    # AVC (Hunter coal paths) and SRS are left as printed codes; the
    # MTP does not expand them.
}
DAYS = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 0}
TIME_RE = re.compile(r'^\d{2}:\d{2}$')


def tokens(line):
    return [(m.group(), (m.start() + m.end()) / 2)
            for m in re.finditer(r'\S+', line)]


def clean_commodity(raw):
    c = raw.replace('General Frei', 'General Freight')
    for prefix, full in (('Passeng', 'Passenger'), ('Intermoda', 'Intermodal'),
                         ('Stee', 'Steel'), ('Mineral', 'Minerals')):
        if c.startswith(prefix):
            return full
    return c


def parse_section(filename, points, aliases):
    pdf = os.path.join(PDF_DIR, filename)
    text = subprocess.run(['pdftotext', '-layout', pdf, '-'],
                          capture_output=True, text=True, check=True).stdout
    trains = []
    for page in text.split('\f'):
        lines = page.splitlines()
        head = next((i for i, l in enumerate(lines)
                     if l.startswith('TRAIN NO')), None)
        if head is None:
            continue
        cols = [(tok, c) for tok, c in tokens(lines[head]) if c > 20]
        if not cols:
            continue

        def assign(line, pred=lambda t: True):
            out = {}
            for tok, c in tokens(line):
                if c <= 20 or not pred(tok):
                    continue
                j = min(range(len(cols)), key=lambda k: abs(cols[k][1] - c))
                if abs(cols[j][1] - c) <= 7:
                    out.setdefault(j, []).append(tok)
            return out

        meta = {}
        for l in lines[head + 1:head + 8]:
            for label in ('LENGTH', 'DAYS', 'OPERATOR', 'COMMODITY'):
                if l.startswith(label):
                    meta[label] = assign(l)
        page_trains = []
        for j, (no, _) in enumerate(cols):
            commodity = clean_commodity(
                ' '.join(meta.get('COMMODITY', {}).get(j, [])))
            if commodity == 'Passenger':
                page_trains.append(None)
                continue
            length = meta.get('LENGTH', {}).get(j, [None])[0]
            page_trains.append({
                'no': no,
                'day': meta.get('DAYS', {}).get(j, [None])[0],
                'operator': meta.get('OPERATOR', {}).get(j, [''])[0],
                'commodity': commodity,
                'lengthM': int(length) if length and length.isdigit()
                           and int(length) > 0 else None,
                'times': {},
            })
        current = None
        for l in lines[head + 7:]:
            if l.startswith('FORMS OR DESTINATION'):
                break
            m = re.match(r'^(.{0,32}?)\s{2,}(arr|dep)\b', l)
            if m:
                name = m.group(1).strip()
                if name:
                    current = aliases.get(name, name)
                kind = m.group(2)
            elif re.match(r'^\s+(arr|dep)\b', l):
                kind = re.match(r'^\s+(arr|dep)\b', l).group(1)
            else:
                continue
            if current not in points:
                continue
            for j, toks in assign(l, lambda t: bool(TIME_RE.match(t))).items():
                t = page_trains[j]
                if t is None:
                    continue
                prev = t['times'].get(current)
                if prev is None or kind == 'dep':
                    t['times'][current] = toks[0]
        trains.extend(t for t in page_trains if t and t['day'] in DAYS
                      and len(t['times']) >= 2)
    return trains


def to_minutes(times):
    out, prev = [], None
    for point, hhmm in times.items():
        h, m = map(int, hhmm.split(':'))
        mins = h * 60 + m
        if prev is not None:
            while mins < prev - 720:
                mins += 1440
        out.append([point, mins])
        prev = mins
    return out


def stitch(legs):
    """Join section legs [(trains, boundary_point), ...] in travel order.

    Same approach as build-freight-sydney-melbourne.py: train number
    must match and the boundary point time must continue
    chronologically (within 18 h, allowing day rollover).
    Returns [(train, stops, nlegs)].
    """
    current = [(t, to_minutes(t['times']), 1) for t in legs[0][0]]
    for trains, boundary in legs[1:]:
        nxt = [(t, to_minutes(t['times'])) for t in trains]
        used = set()
        joined = []
        for t, stops, n in current:
            match = None
            if stops and stops[-1][0] == boundary:
                for i, (u, ustops) in enumerate(nxt):
                    if i in used or u['no'] != t['no'] or not ustops \
                            or ustops[0][0] != boundary:
                        continue
                    shift = round((stops[-1][1] - ustops[0][1]) / 1440) * 1440
                    if -60 <= ustops[0][1] + shift - stops[-1][1] <= 18 * 60:
                        match = (i, shift)
                        break
            if match is not None:
                i, shift = match
                used.add(i)
                ustops = nxt[i][1]
                joined.append((t, stops + [[p, m + shift]
                                            for p, m in ustops[1:]], n + 1))
            else:
                joined.append((t, stops, n))
        for i, (u, ustops) in enumerate(nxt):
            if i not in used:
                joined.append((u, ustops, 1))
        current = joined
    return current


def hav_km(a, b):
    r = 6371.0
    dla = math.radians(b[0] - a[0])
    dlo = math.radians(b[1] - a[1])
    h = (math.sin(dla / 2) ** 2 + math.cos(math.radians(a[0]))
         * math.cos(math.radians(b[0])) * math.sin(dlo / 2) ** 2)
    return 2 * r * math.asin(math.sqrt(h))


def make_paths(groups, points, keep):
    """groups: [(direction, stitched list)]; keep(stops, nlegs) -> bool."""
    paths, dropped = [], 0
    for direction, group in groups:
        for t, stops, nlegs in group:
            clean = []
            for p, m in stops:
                if clean and p == clean[-1][0]:
                    continue
                clean.append([p, m])
            # Long yard dwell at the Newcastle end (steel trains sit at
            # Port Waratah for hours): start/end at Waratah instead of
            # crawling Islington Junction <-> Waratah for hours.
            if len(clean) >= 2 and clean[0][0] == 'Islington Junction' \
                    and clean[1][0] == 'Waratah' \
                    and clean[1][1] - clean[0][1] > 120:
                clean = clean[1:]
            if len(clean) >= 2 and clean[-1][0] == 'Islington Junction' \
                    and clean[-2][0] == 'Waratah' \
                    and clean[-1][1] - clean[-2][1] > 120:
                clean = clean[:-1]
            mins = [m for _, m in clean]
            if len(clean) < 3 or mins != sorted(mins) \
                    or not keep(clean, nlegs):
                dropped += 1
                continue
            paths.append({
                'no': t['no'], 'day': DAYS[t['day']],
                'operator': OPERATORS.get(t['operator'], t['operator']),
                'commodity': t['commodity'], 'lengthM': t['lengthM'],
                'direction': direction,
                'from': clean[0][0], 'to': clean[-1][0],
                'stops': clean,
            })
    paths.sort(key=lambda p: (p['day'], p['stops'][0][1], p['no']))
    return paths, dropped


def substantial(points):
    def keep(stops, nlegs):
        return hav_km(points[stops[0][0]], points[stops[-1][0]]) >= 30
    return keep


def write_corridor(filename, label, note, points, paths):
    out = {
        'corridor': label,
        'source': 'ARTC Master Train Plan, effective 15 November 2026',
        'effective': '2026-11-15',
        'note': note,
        'points': points,
        'paths': paths,
    }
    dest = os.path.join(ROOT, 'public', filename)
    with open(dest, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f'{label}: {len(paths)} paths, '
          f'{os.path.getsize(dest) // 1024} KB -> {dest} '
          f'(now run build-freight-line.py)')


def load_section(tag, filename, points, aliases):
    trains = parse_section(filename, points, aliases)
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, f'{tag}.json'), 'w') as f:
        json.dump({'section': tag, 'effective': '2026-11-15',
                   'trains': trains}, f, indent=1)
    print(f'{tag}: {len(trains)} freight trains')
    return trains


def main():
    # Sydney-Brisbane: only Telegraph Point-crossing (stitched) paths.
    b001 = load_section('nswqld-001', 'NSWQLD-001.pdf',
                        BRISBANE_POINTS, BRISBANE_ALIASES)
    b200 = load_section('nswqld-200', 'NSWQLD-200.pdf',
                        BRISBANE_POINTS, BRISBANE_ALIASES)
    b400 = load_section('nswqld-400', 'NSWQLD-400.pdf',
                        BRISBANE_POINTS, BRISBANE_ALIASES)
    b500 = load_section('nswqld-500', 'NSWQLD-500.pdf',
                        BRISBANE_POINTS, BRISBANE_ALIASES)
    north = stitch([(b001, None), (b400, 'Telegraph Point')])
    south = stitch([(b500, None), (b200, 'Telegraph Point')])
    paths, dropped = make_paths(
        [('north', north), ('south', south)], BRISBANE_POINTS,
        lambda stops, nlegs: nlegs >= 2)
    print(f'sydney-brisbane dropped {dropped} non-crossing/short paths')
    write_corridor(
        'freight-sydney-brisbane.json', 'Sydney–Brisbane',
        'Booked freight paths (timetable estimate). Freight may run '
        'early, late or not at all. Stops are [timing point, minutes '
        'since midnight NSW/Melbourne time on start day]; ARTC prints '
        'this section in NSW time throughout, including Acacia Ridge. '
        'Modelled Islington Junction (Newcastle) to Acacia Ridge / '
        'Bromelton Intermodal Siding; Sydney terminals south of '
        'Islington Junction are not modelled.',
        BRISBANE_POINTS, paths)

    # Hunter Valley Kooragang-Gulgong-Parkes.
    h001 = load_section('nswhvr-001', 'NSWHVR-001.pdf',
                        HUNTER_POINTS, HUNTER_ALIASES)
    h200 = load_section('nswhvr-200', 'NSWHVR-200.pdf',
                        HUNTER_POINTS, HUNTER_ALIASES)
    h600 = load_section('nswhvr-600', 'NSWHVR-600.pdf',
                        HUNTER_POINTS, HUNTER_ALIASES)
    h700 = load_section('nswhvr-700', 'NSWHVR-700.pdf',
                        HUNTER_POINTS, HUNTER_ALIASES)
    west = stitch([(h001, None), (h600, 'Gulgong')])
    east = stitch([(h700, None), (h200, 'Gulgong')])
    paths, dropped = make_paths(
        [('west', west), ('east', east)], HUNTER_POINTS,
        substantial(HUNTER_POINTS))
    print(f'hunter-valley dropped {dropped} short/non-monotonic paths')
    write_corridor(
        'freight-hunter-valley.json',
        'Hunter Valley (Kooragang–Gulgong–Parkes)',
        'Booked freight paths (timetable estimate), mostly coal. '
        'Freight may run early, late or not at all. Stops are '
        '[timing point, minutes since midnight NSW/Melbourne time on '
        'start day]. Mine-branch terminals are shown at their '
        'main-line junction; short Newcastle staging paths and '
        'terminal approaches under 30 km are not shown. Parkes end '
        'is Goobang Jct.',
        HUNTER_POINTS, paths)

    # Muswellbrook-Moree.
    m400 = load_section('nswhvr-400', 'NSWHVR-400.pdf',
                        MOREE_POINTS, MOREE_ALIASES)
    m500 = load_section('nswhvr-500', 'NSWHVR-500.pdf',
                        MOREE_POINTS, MOREE_ALIASES)
    paths, dropped = make_paths(
        [('north', [(t, to_minutes(t['times']), 1) for t in m400]),
         ('south', [(t, to_minutes(t['times']), 1) for t in m500])],
        MOREE_POINTS, substantial(MOREE_POINTS))
    print(f'hunter-moree dropped {dropped} short/non-monotonic paths')
    write_corridor(
        'freight-hunter-moree.json',
        'Hunter Valley (Muswellbrook–Moree)',
        'Booked freight paths (timetable estimate), mostly coal and '
        'grain. Freight may run early, late or not at all. Stops are '
        '[timing point, minutes since midnight NSW/Melbourne time on '
        'start day]. Mine-branch terminals are shown at their '
        'main-line junction.',
        MOREE_POINTS, paths)


if __name__ == '__main__':
    main()
