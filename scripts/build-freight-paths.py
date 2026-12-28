#!/usr/bin/env python3
"""Build public/freight-melbourne-adelaide.json from parsed ARTC MTP sections.

Source: ARTC Master Train Plan, VIC-SA sections 200/250/300/350,
effective 19 April 2026 (https://www.artc.com.au/customers/operations/mtp/).
The section PDFs were parsed into scripts/freight-data/section-*.json
(train columns aligned by continuity; blank cells omitted in text
extraction). ARTC's site blocks this VM's downloads, so when a new
edition lands, download the four section PDFs in a browser, extract
with `pdftotext -layout`, re-parse into the same section JSON shape,
and rerun this script. Times are booked path times, not live running.

Timezone: section 200/250 times are Victorian local. In section 300,
Dimboola/Nhill/Kaniva are VIC time and Wolseley onward is SA local
(30 min behind VIC year-round). In section 350, Keswick..Bordertown
are SA local and Wolseley dep onward is VIC time. Everything is
converted to minutes since midnight Victorian time on the path's
start day (values may exceed 1440 for overnight runs).
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'scripts', 'freight-data')

# Timing-point coordinates (OpenStreetMap/Nominatim, checked 2026-12-28;
# loops approximated at their named locality/track position).
POINTS = {
    'Tottenham': [-37.7993, 144.8632],
    'ANZAC Siding': [-37.8010, 144.8450],
    'SCT - Laverton Loop': [-37.8638, 144.7723],
    'Manor Loop': [-37.9226, 144.6015],
    'North Shore Platform': [-38.0983, 144.3654],
    'Gheringhap Loop': [-38.0748, 144.2321],
    'Maroona': [-37.4225, 142.8464],
    'Ararat Siding': [-37.2823, 142.9373],
    'Stawell': [-37.0593, 142.7734],
    'Murtoa Station': [-36.6194, 142.4678],
    'Horsham': [-36.7076, 142.2009],
    'Dimboola Loop': [-36.4520, 142.0309],
    'Nhill': [-36.3320, 141.6538],
    'Kaniva Loop': [-36.3796, 141.2418],
    'Wolseley': [-36.3669, 140.9059],
    'Bordertown': [-36.3105, 140.7774],
    'Keith': [-36.0984, 140.3530],
    'Tintinara': [-35.8834, 140.0565],
    'Tailem Bend': [-35.2549, 139.4560],
    'Murray Bridge': [-35.1165, 139.2750],
    'Mt Barker Junction': [-35.0257, 138.8686],
    'Belair': [-34.9983, 138.6324],
    'Keswick': [-34.9381, 138.5811],
}
OPERATORS = {
    'PNT': 'Pacific National', 'PNB': 'Pacific National',
    'SCT': 'SCT Logistics', 'GWI': 'Aurizon', 'QUB': 'Qube',
    'SSR': 'SSR', 'AUR': 'Aurizon', 'CLK': 'Clark Rail',
}
DAYS = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 0}
# Points whose printed times are SA local, per direction.
SA_WEST = {'Wolseley', 'Bordertown', 'Keith', 'Tintinara', 'Tailem Bend',
           'Murray Bridge', 'Mt Barker Junction', 'Belair', 'Keswick'}
SA_EAST = {'Keswick', 'Belair', 'Mt Barker Junction', 'Murray Bridge',
           'Tailem Bend', 'Tintinara', 'Keith', 'Bordertown'}


def load(section):
    with open(os.path.join(DATA, f'section-{section}.json')) as f:
        return json.load(f)['trains']


def to_minutes(times, sa_points):
    """Ordered [(point, minutes VIC time)] unwrapped past midnight."""
    out, prev = [], None
    for point, hhmm in times.items():
        h, m = map(int, hhmm.split(':'))
        mins = h * 60 + m + (30 if point in sa_points else 0)
        if prev is not None:
            while mins < prev - 720:  # midnight wrap, not a dwell
                mins += 1440
        out.append([point, mins])
        prev = mins
    return out


def stitch(first, second, sa_first, sa_second):
    """Join two section legs at Dimboola Loop (matched by train + time)."""
    used, paths = set(), []
    for t in first:
        stops = to_minutes(t['times'], sa_first)
        match = None
        dim = t['times'].get('Dimboola Loop')
        if dim:
            for i, u in enumerate(second):
                if i in used or u['no'] != t['no']:
                    continue
                if u['times'].get('Dimboola Loop') == dim:
                    match = i
                    break
        if match is not None:
            used.add(match)
            leg2 = to_minutes(second[match]['times'], sa_second)
            base = stops[-1][1]
            # leg2 starts at Dimboola; shift so it continues from base.
            shift = base - leg2[0][1]
            stops = stops + [[p, m + shift] for p, m in leg2[1:]]
        paths.append((t, stops))
    for i, u in enumerate(second):
        if i not in used:
            paths.append((u, to_minutes(u['times'], sa_second)))
    return paths


def main():
    west = stitch(load('200'), load('300'), set(), SA_WEST)
    east = stitch(load('350'), load('250'), SA_EAST, set())
    paths = []
    for direction, group in (('west', west), ('east', east)):
        for t, stops in group:
            if len(stops) < 2:
                continue
            paths.append({
                'no': t['no'], 'day': DAYS[t['day']],
                'operator': OPERATORS.get(t['operator'], t['operator']),
                'commodity': t['commodity'], 'lengthM': t.get('lengthM'),
                'direction': direction,
                'from': stops[0][0], 'to': stops[-1][0],
                'stops': stops,
            })
    paths.sort(key=lambda p: (p['day'], p['stops'][0][1], p['no']))
    out = {
        'corridor': 'Melbourne–Adelaide',
        'source': 'ARTC Master Train Plan, effective 19 April 2026',
        'effective': '2026-04-19',
        'note': 'Booked freight paths (timetable estimate). Freight may '
                'run early, late or not at all. Times converted to '
                'Victorian local; stops are [timing point, minutes '
                'since midnight on start day].',
        'points': POINTS,
        'paths': paths,
    }
    dest = os.path.join(ROOT, 'public', 'freight-melbourne-adelaide.json')
    with open(dest, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    through = sum(1 for p in paths
                  if {p['from'], p['to']} & {'Tottenham', 'ANZAC Siding',
                                             'SCT - Laverton Loop'}
                  and 'Keswick' in (p['from'], p['to']))
    print('NOTE: now run scripts/build-freight-line.py to embed the corridor polyline')
    print(f'{len(paths)} paths ({through} Melbourne<->Keswick through), '
          f'{os.path.getsize(dest)//1024} KB -> {dest}')
    for p in paths:
        mins = [m for _, m in p['stops']]
        assert mins == sorted(mins), (p['no'], p['day'], mins)


if __name__ == '__main__':
    main()
