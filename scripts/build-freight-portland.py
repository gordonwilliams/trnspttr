#!/usr/bin/env python3
"""Build public/freight-maroona-portland.json from ARTC MTP section 600.

Source: ARTC Master Train Plan, VIC-SA section 600/601
(Maroona-Portland / Portland-Maroona), effective 15 November 2026:
  https://www.artc.com.au/uploads/MTP_2026-11-15_VIC-SA-600.pdf
Download it (curl with a browser UA), then:
  python3 scripts/build-freight-portland.py [pdf-path]
Parsed section data is saved to scripts/freight-data/vicsa-600.json.
Then run: python3 scripts/build-freight-line.py maroona-portland
to embed the corridor polyline.

IMPORTANT: the 15 Nov 2026 section 600/601 pages are BLANK - header
and footer only, no train columns at all (checked 2026-12-29; the
Apr 2026, Jan 2026 and Oct 2025 editions are blank too). The
Maroona-Portland line carries seasonal grain (and sleeper-delivery
trains for the 2026-28 upgrade) that run as-required, not as booked
Master Train Plan paths, so there are no paths to model. This script
still emits the corridor file (points + empty paths) so the line can
be drawn and so a future MTP edition that does book paths here will
be picked up by re-running it. Do NOT invent paths to fill the gap.

Only the Maroona-Portland extent is modelled. Any through working
would join/leave the Melbourne-Adelaide corridor at Maroona (section
200/250); no Portland-destination paths appear there either.
Times (if any appear) are Victorian local, converted to minutes
since midnight on the path's start day (may exceed 1440 overnight).
Passenger trains are excluded (none are permitted on this line).
"""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'scripts', 'freight-data')
PDF = sys.argv[1] if len(sys.argv) > 1 else '/tmp/mtp-portland/vicsa-600.pdf'
EFFECTIVE = '2026-11-15'

# Timing points in corridor order (Maroona -> Portland). Locations
# from ARTC RAS I1 Maroona-Portland network diagram (Maroona, Willaura,
# Glenthompson, Dunkeld, Grampians Loop, Hamilton, Chrome Loop,
# Heywood, Kalari Siding, Portland); coordinates OpenStreetMap,
# snapped onto the track, checked 2026-12-29. Grampians/Chrome loop
# positions approximated at their RAS kilometrage along the line.
POINTS = {
    'Maroona': [-37.4376, 142.8628],
    'Willaura': [-37.5451, 142.7428],
    'Glenthompson': [-37.6398, 142.5457],
    'Dunkeld': [-37.6533, 142.3436],
    'Grampians Loop': [-37.6978, 142.1420],
    'Hamilton': [-37.7464, 142.0287],
    'Chrome Loop': [-37.8246, 141.8373],
    'Heywood': [-38.1346, 141.6308],
    'Kalari Siding': [-38.3288, 141.5892],
    'Portland': [-38.3456, 141.5912],
}
# Row-name variants a future MTP edition might print.
ALIASES = {
    'Glenthompson Loop': 'Glenthompson',
    'Glen Thompson': 'Glenthompson',
    'Heywood Loop': 'Heywood',
    'Portland Junc': 'Portland',
    'Portland Junction': 'Portland',
    'Portland Freight': 'Portland',
}
OPERATORS = {
    'PNT': 'Pacific National', 'PNB': 'Pacific National',
    'SCT': 'SCT Logistics', 'GWI': 'Aurizon', 'QUB': 'Qube',
    'SSR': 'SSR', 'AUR': 'Aurizon', 'CLK': 'Clark Rail',
}
DAYS = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 0}
TIME_RE = re.compile(r'^\d{2}:\d{2}$')


def _tokens(line):
    return [(m.group(), (m.start() + m.end()) / 2)
            for m in re.finditer(r'\S+', line)]


def parse_pdf(pdf):
    """Parse MTP section 600/601 (pdftotext -layout column assignment,
    same approach as build-freight-paths.py). Page 600 is
    Maroona->Portland ('south'), page 601 Portland->Maroona
    ('north'). Passenger excluded; dep preferred over arr."""
    text = subprocess.run(['pdftotext', '-layout', pdf, '-'],
                          capture_output=True, text=True, check=True).stdout
    trains = []
    for page in text.split('\f'):
        if 'Maroona - Portland' in page:
            direction = 'south'
        elif 'Portland - Maroona' in page:
            direction = 'north'
        else:
            continue
        lines = page.splitlines()
        head = next((i for i, l in enumerate(lines)
                     if l.startswith('TRAIN NO')), None)
        if head is None:
            continue  # blank page: no booked paths this edition
        cols = [(tok, c) for tok, c in _tokens(lines[head]) if c > 20]
        if not cols:
            continue

        def assign(line, pred=lambda t: True):
            out = {}
            for tok, c in _tokens(line):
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
            commodity = ' '.join(meta.get('COMMODITY', {}).get(j, []))
            commodity = commodity.replace('General Frei', 'General Freight')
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
                'direction': direction,
                'times': {},
            })
        current = None
        for l in lines[head + 7:]:
            if l.startswith('FORMS OR DESTINATION'):
                dest = assign(l)
                for j, toks in dest.items():
                    if page_trains[j] is not None:
                        page_trains[j]['destCode'] = toks[0]
                break
            m = re.match(r'^(.{0,26}?)\s{2,}(arr|dep)\b', l)
            if m:
                name = m.group(1).strip()
                if name:
                    current = ALIASES.get(name, name)
                kind = m.group(2)
            elif re.match(r'^\s+(arr|dep)\b', l):
                kind = re.match(r'^\s+(arr|dep)\b', l).group(1)
            else:
                continue
            if current not in POINTS:
                continue
            for j, toks in assign(l, lambda t: bool(TIME_RE.match(t))).items():
                t = page_trains[j]
                if t is None:
                    continue
                prev = t['times'].get(current)
                if prev is None or kind == 'dep':
                    t['times'][current] = toks[0]
        trains.extend(t for t in page_trains if t and t['day'] in DAYS
                      and len(t['times']) >= 1)
    return trains


def to_minutes(times):
    """Ordered [(point, minutes VIC time)] unwrapped past midnight.
    Rows print in travel order, so dict order is already correct."""
    out, prev = [], None
    for point, hhmm in times.items():
        h, m = map(int, hhmm.split(':'))
        mins = h * 60 + m
        if prev is not None:
            while mins < prev - 720:  # midnight wrap, not a dwell
                mins += 1440
        out.append([point, mins])
        prev = mins
    return out


def main():
    trains = parse_pdf(PDF)
    os.makedirs(DATA, exist_ok=True)
    with open(os.path.join(DATA, 'vicsa-600.json'), 'w') as f:
        json.dump({'section': '600', 'effective': EFFECTIVE,
                   'trains': trains, 'uncertain': []}, f, indent=1)
    print(f'section 600/601: {len(trains)} freight trains')
    if not trains:
        print('NOTE: MTP section 600/601 is blank this edition - no '
              'booked paths. Seasonal grain runs as-required and is '
              'not in the Master Train Plan.')
    paths = []
    for t in trains:
        stops = to_minutes(t['times'])
        if len(stops) < 2:
            continue
        paths.append({
            'no': t['no'], 'day': DAYS[t['day']],
            'operator': OPERATORS.get(t['operator'], t['operator']),
            'commodity': t['commodity'], 'lengthM': t.get('lengthM'),
            'direction': t['direction'],
            'from': stops[0][0], 'to': stops[-1][0],
            'stops': stops,
        })
    paths.sort(key=lambda p: (p['day'], p['stops'][0][1], p['no']))
    out = {
        'corridor': 'Maroona–Portland',
        'source': 'ARTC Master Train Plan, effective 15 November 2026',
        'effective': EFFECTIVE,
        'note': 'Booked freight paths (timetable estimate). The ARTC '
                'Master Train Plan section 600/601 (Maroona–Portland) '
                'lists no booked paths in the 15 November 2026 '
                'edition: seasonal grain trains on this line run '
                'as-required, so no pins are shown. Only the '
                'Maroona–Portland extent is modelled; through '
                'workings would join the Melbourne–Adelaide corridor '
                'at Maroona. Stops are [timing point, minutes since '
                'midnight Victorian time on start day].',
        'points': POINTS,
        'paths': paths,
    }
    dest = os.path.join(ROOT, 'public', 'freight-maroona-portland.json')
    with open(dest, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print('NOTE: now run scripts/build-freight-line.py maroona-portland '
          'to embed the corridor polyline')
    print(f'{len(paths)} paths, {os.path.getsize(dest)//1024} KB -> {dest}')
    for p in paths:
        mins = [m for _, m in p['stops']]
        assert mins == sorted(mins), (p['no'], p['day'], mins)


if __name__ == '__main__':
    main()
