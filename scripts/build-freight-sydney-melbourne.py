#!/usr/bin/env python3
"""Build public/freight-sydney-melbourne.json from ARTC MTP section PDFs.

Source: ARTC Master Train Plan, NSWVIC sections 200/300/400/500/600/700,
effective 15 November 2026 (https://www.artc.com.au/customers/operations/mtp/).
Download the section PDFs in a browser (or curl with a browser UA; the
site is flaky from this VM, retry) into a directory as nov-<section>.pdf,
then: python3 scripts/build-freight-sydney-melbourne.py [pdf-dir]
Parsed section data is saved to scripts/freight-data/nswvic-<section>.json.
Then run: python3 scripts/build-freight-line.py sydney-melbourne

Sections: southbound 200 (Sydney-Goulburn) -> 400 (Goulburn-Albury) ->
600 (Albury-Tottenham); northbound 700 -> 500 -> 300. Legs are stitched
by train number + boundary timing-point continuity. Passenger trains
excluded. Only paths crossing a section boundary or covering a full
section are kept (local/short workings within one section are dropped).
Times are AEDT both ends; stops are minutes since midnight on start day
(may exceed 1440 overnight). Sydney terminals beyond Glenfield/Macarthur
(Enfield/Botany) are not modelled; pins start/end at those points.
"""
import json, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'scripts', 'freight-data')
PDF_DIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/mtp'

# Corridor timing points in Melbourne -> Sydney order, with coordinates
# (OpenStreetMap/Nominatim station points checked 2026-12-28; Somerton
# Loop and SCT Barnawartha approximated at trackside, projection in
# build-freight-line.py snaps them onto the line).
POINTS = {
    'Tottenham': [-37.7993, 144.8632],
    'Somerton Loop': [-37.6270, 144.9450],
    'Seymour': [-37.0245, 145.1385],
    'Benalla': [-36.5447, 145.9837],
    'Wangaratta': [-36.3550, 146.3172],
    'SCT Barnawartha': [-36.1250, 146.6850],
    'Albury': [-36.0840, 146.9245],
    'Culcairn': [-35.6660, 147.0383],
    'Wagga Wagga': [-35.1204, 147.3685],
    'Junee': [-34.8705, 147.5847],
    'Cootamundra': [-34.6411, 148.0304],
    'Harden': [-34.5535, 148.3715],
    'Yass Jct': [-34.8090, 148.9153],
    'Goulburn': [-34.7584, 149.7194],
    'Moss Vale': [-34.5482, 150.3713],
    'Mittagong': [-34.4525, 150.4480],
    'Picton': [-34.1790, 150.6126],
    'Macarthur': [-34.0720, 150.7972],
    'Glenfield Loop': [-33.9722, 150.8931],
}
# Printed row name -> corridor point name.
ALIASES = {'Seymour Loop': 'Seymour', 'Seymour Platform': 'Seymour'}
OPERATORS = {
    'PNT': 'Pacific National', 'PNB': 'Pacific National',
    'SCT': 'SCT Logistics', 'GWI': 'Aurizon', 'AUR': 'Aurizon',
    'QUB': 'Qube', 'SSR': 'SSR', 'CLK': 'NSW TrainLink',
    'VLP': 'V/Line', 'GSR': 'Journey Beyond', 'CTYR': 'Sydney Trains',
    'RC': 'RailCorp',
}
DAYS = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 0}
TIME_RE = re.compile(r'^\d{2}:\d{2}$')


def tokens(line):
    return [(m.group(), (m.start() + m.end()) / 2)
            for m in re.finditer(r'\S+', line)]


def parse_section(section):
    pdf = os.path.join(PDF_DIR, f'nov-{section}.pdf')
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
                'times': {},
            })
        current = None
        for l in lines[head + 7:]:
            if l.startswith('FORMS OR DESTINATION'):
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
                # Prefer dep; keep first arr if no dep seen. A later dep
                # at the same point replaces an arr.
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

    A leg joins the next when train number matches and the boundary
    point time continues chronologically (within 18 h, allowing the
    next section's day to roll over). Returns [(train, stops, nlegs)].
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
                    # ustops minutes are relative to its own start day;
                    # shift by whole days to continue from stops end.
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


# Full-section endpoints: a single-leg path counts as corridor traffic
# only if it covers (nearly) a whole section.
SECTION_SPANS = [
    {'Tottenham', 'Albury'}, {'Albury', 'Goulburn'},
    {'Goulburn', 'Macarthur'}, {'Goulburn', 'Glenfield Loop'},
]


def keep(stops, nlegs):
    if len(stops) < 3:
        return False
    if nlegs >= 2:
        return True
    ends = {stops[0][0], stops[-1][0]}
    return any(span <= ends or ends == span for span in SECTION_SPANS) \
        or len(stops) >= 6


def main():
    sections = {}
    for s in ('200', '300', '400', '500', '600', '700'):
        sections[s] = parse_section(s)
        with open(os.path.join(DATA, f'nswvic-{s}.json'), 'w') as f:
            json.dump({'section': s, 'effective': '2026-11-15',
                       'trains': sections[s]}, f, indent=1)
        print(f'section {s}: {len(sections[s])} freight trains')
    # Boundary named on each leg after the first is the join point.
    south = stitch([(sections['200'], None),
                    (sections['400'], 'Goulburn'),
                    (sections['600'], 'Albury')])
    north = stitch([(sections['700'], None),
                    (sections['500'], 'Albury'),
                    (sections['300'], 'Goulburn')])
    paths = []
    for direction, group in (('south', south), ('north', north)):
        for t, stops, nlegs in group:
            # Drop non-monotonic duplicates at stitch boundaries.
            clean = []
            for p, m in stops:
                if clean and p == clean[-1][0]:
                    continue
                clean.append([p, m])
            if not keep(clean, nlegs):
                continue
            mins = [m for _, m in clean]
            if mins != sorted(mins):
                print('skip non-monotonic', t['no'], t['day'], clean)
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
    out = {
        'corridor': 'Sydney–Melbourne',
        'source': 'ARTC Master Train Plan, effective 15 November 2026',
        'effective': '2026-11-15',
        'note': 'Booked freight paths (timetable estimate). Freight may '
                'run early, late or not at all. Stops are [timing point, '
                'minutes since midnight AEDT on start day]. Sydney '
                'terminals beyond Glenfield/Macarthur not modelled.',
        'points': POINTS,
        'paths': paths,
    }
    dest = os.path.join(ROOT, 'public', 'freight-sydney-melbourne.json')
    with open(dest, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    through = sum(1 for p in paths
                  if 'Tottenham' in (p['from'], p['to'])
                  and {'Macarthur', 'Glenfield Loop'} & {p['from'], p['to']})
    print('NOTE: now run scripts/build-freight-line.py sydney-melbourne')
    print(f'{len(paths)} paths ({through} Tottenham<->Sydney through), '
          f'{os.path.getsize(dest)//1024} KB -> {dest}')


if __name__ == '__main__':
    main()
