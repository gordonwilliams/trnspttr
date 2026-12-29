#!/usr/bin/env python3
"""Build the two western freight corridor data files from ARTC MTP PDFs.

Outputs (data only; the app/UI wiring is separate):
  public/freight-adelaide-kalgoorlie.json
    "Adelaide–Kalgoorlie (for Perth)", modelled Dry Creek (Adelaide) –
    Spencer Junction – Cook – Parkeston (Kalgoorlie). The Nov 2026 MTP
    SANTWA sections end at Parkeston / the Arc–ARTC boundary; the
    Parkeston–Perth section is on the WA network and is NOT in the MTP,
    so pins start/end at Parkeston.
  public/freight-broken-hill.json
    "Sydney–Adelaide via Broken Hill", modelled Cootamundra West –
    Parkes – Condobolin – Ivanhoe – Menindee – Broken Hill –
    Peterborough – Crystal Brook. Sydney–Cootamundra and
    Crystal Brook–Adelaide are the connecting corridors, modelled
    separately (Sydney–Melbourne / Adelaide–Kalgoorlie files).

Source: ARTC Master Train Plan effective 15 November 2026
(https://www.artc.com.au/customers/operations/mtp/). Download into a
directory (curl with a browser UA + retries; the site is flaky):
  for s in SANTWA-001 SANTWA-100 SANTWA-200 SANTWA-300 SANTWA-400 \
           SANTWA-500 NSW-SA-001 NSW-SA-100 NSW-SA-200 NSW-SA-300; do
    curl -L -A Mozilla -o $s.pdf \
      https://www.artc.com.au/uploads/MTP_2026-11-15_$s.pdf; done
then: python3 scripts/build-freight-west.py [pdf-dir]
Parsed section data is saved to scripts/freight-data/santwa-*.json and
nswsa-*.json. Then embed the polylines:
  python3 scripts/build-freight-line.py adelaide-kalgoorlie
  python3 scripts/build-freight-line.py broken-hill
Times are booked path times, not live running. Passenger trains
(Indian Pacific, Ghan, NSW TrainLink Broken Hill Xplorer) excluded.
Only substantial paths are kept (modelled span >= 150 km); short
locals/shuttles are dropped. Whyalla-branch trains are excluded from
the Adelaide–Kalgoorlie corridor (they leave it at Spencer Junction);
Adelaide–Darwin trains are kept over the shared Dry Creek–Tarcoola
stretch and Pimba (Roxby Downs) trains to Pimba, where they diverge.

Timezone (verified 2026-12-29 against the section footers and the
passenger paths in the same PDFs): each section is printed in one
zone, labelled EST / CST / WST in its footer, and in the November
(daylight-saving) edition those are AEDT (UTC+11), ACDT (UTC+10:30)
and AWST (UTC+8). Evidence: NSW TrainLink WP46 departs Broken Hill
08:15 in the EST section = 07:45 ACDT local (published), and the
Indian Pacific arrives Broken Hill 08:15 in the CST section (published
08:15 ACDT) and Cook 12:37 CST / departs 13:10 WST. The zone boundary
is the boundary station itself: arrival is printed in the arriving
zone, departure in the departing zone (Cook CST/WST, Broken Hill
EST/CST). Everything is converted to minutes since midnight
Melbourne (AEDT) time on the path's start day: EST +0, CST +30,
WST +180. Values may exceed 1440 (Adelaide–Parkeston takes ~2 days);
the app checks start offsets back to three days. NOTE: this assumes
the daylight-saving offsets year-round, like the existing corridors —
in winter (AEST/ACST) every pin would be an hour out until the MTP
edition / offsets are refreshed.
"""
import json, math, os, re, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, 'scripts', 'freight-data')
PDF_DIR = sys.argv[1] if len(sys.argv) > 1 else '/tmp/mtp-west'
EFFECTIVE = '2026-11-15'

# Corridor timing points in travel order (westbound), coordinates from
# OpenStreetMap station/yard nodes checked 2026-12-29; a few remote
# sidings with no OSM node (Bookaloo, Wynbring, Barton, Denman,
# Kinalung) are approximated at their trackside locality and snapped
# onto the line by build-freight-line.py's projection.
WEST_POINTS = {
    'Dry Creek': [-34.8279, 138.5882],
    'Bolivar': [-34.6901, 138.5857],
    'Two Wells': [-34.5837, 138.5168],
    'Mallala': [-34.4415, 138.5084],
    'Bowmans': [-34.1588, 138.2609],
    'Snowtown': [-33.7829, 138.2147],
    'Crystal Brook': [-33.3518, 138.2068],
    'Coonamia': [-33.1929, 138.0434],
    'Pt Pirie': [-33.1850, 138.0100],
    'Port Germein': [-33.0164, 138.0089],
    'Winninowie': [-32.6254, 137.9161],
    'Port Augusta': [-32.4936, 137.7673],
    'Spencer Junction': [-32.4788, 137.7730],
    'Bookaloo': [-31.8800, 137.3485],
    'Pimba': [-31.2557, 136.8038],
    'Coondambo': [-31.0247, 135.6903],
    'Kingoonya': [-30.9131, 135.3175],
    'Tarcoola': [-30.7082, 134.6000],
    'Malbooma': [-30.6740, 134.1766],
    'Wynbring': [-30.5600, 133.5400],
    'Barton': [-30.4878, 132.4560],
    'Ooldea': [-30.4578, 131.8386],
    'Watson': [-30.4832, 131.5102],
    'Cook': [-30.6131, 130.4134],
    'Denman': [-30.6600, 129.9700],
    'Hughes': [-30.7115, 129.5104],
    'Deakin': [-30.7672, 128.9689],
    'Forrest': [-30.8504, 128.1056],
    'Mundrabilla': [-30.9028, 127.5294],
    'Loongana': [-30.9451, 127.0378],
    'Nurina': [-30.9850, 126.5448],
    'Haig': [-31.0049, 126.0916],
    'Wilban': [-31.0120, 125.7027],
    'Rawlinna': [-31.0087, 125.3324],
    'Naretha': [-31.0007, 124.8317],
    'Boonderoo': [-31.0151, 124.4748],
    'Zanthus': [-31.0316, 123.5697],
    'Coonana': [-31.0225, 123.1587],
    'Karonie': [-30.9676, 122.5395],
    'Curtin': [-30.9129, 122.0124],
    'Golden Ridge': [-30.8482, 121.6584],
    'Parkeston': [-30.7295, 121.5031],
}
BH_POINTS = {
    'Cootamundra West': [-34.6311, 148.0348],
    'Stockinbingal': [-34.5007, 147.8796],
    'Milvale': [-34.3149, 147.9149],
    'Bribbaree': [-34.1188, 147.8797],
    'Quandialla': [-34.0139, 147.7912],
    'Caragabal': [-33.7786, 147.7535],
    'Wirrinya': [-33.6755, 147.8035],
    'Forbes': [-33.3791, 148.0119],
    'Goobang Jct': [-33.1365, 148.1370],
    'Bogan Gate': [-33.1086, 147.8026],
    'Yarrabandai': [-33.1280, 147.5790],
    'Condobolin': [-33.0841, 147.1531],
    'Kiacatoo': [-33.0342, 146.8197],
    'Euabalong West': [-33.0548, 146.3910],
    'Matakana': [-32.9904, 145.9036],
    'Roto': [-33.0509, 145.4637],
    'Trida': [-33.0208, 145.0175],
    'Ivanhoe': [-32.9144, 144.3117],
    'Darnick': [-32.8508, 143.6254],
    'Kaleentha': [-32.6180, 143.0210],
    'Menindee': [-32.3894, 142.4247],
    'Kinalung': [-32.0839, 142.0064],
    'Broken Hill': [-31.9594, 141.4667],
    'Mingary': [-32.1278, 140.7411],
    'Olary': [-32.2803, 140.3265],
    'Mannahill': [-32.4311, 139.9881],
    'Yunta': [-32.5804, 139.5636],
    'Hillgrange': [-32.8929, 139.2003],
    'Peterborough': [-32.9742, 138.8364],
    'Yongala': [-33.0288, 138.7492],
    'Jamestown': [-33.2054, 138.6053],
    'Caltowie': [-33.1838, 138.4834],
    'Gladstone': [-33.2697, 138.3579],
    'Crystal Brook': [-33.3518, 138.2068],
}
# Printed row name -> corridor point name.
ALIASES = {
    'Pt Augusta': 'Port Augusta',
    'Port Augusta Station': 'Port Augusta',
    'Dry Creek Loop': 'Dry Creek',
    'Denman (SA)': 'Denman',
    'Crystal Brook South': 'Crystal Brook',
    'SCT Parkes': 'Goobang Jct',
    'Parkes Logistics Termina': 'Goobang Jct',  # truncated in the PDF
}
# Rows that mark a train as leaving the corridor on a branch.
BRANCH_ROWS = {'Whyalla': 'Whyalla', 'Roopena': 'Whyalla',
               'Northgate': 'Darwin line'}
OPERATORS = {
    'PNT': 'Pacific National', 'PNB': 'Pacific National',
    'SCT': 'SCT Logistics', 'GWI': 'Aurizon', 'AUR': 'Aurizon',
    'QUB': 'Qube', 'SSR': 'SSR', 'CLK': 'NSW TrainLink',
    'GSR': 'Journey Beyond',
}
DAYS = {'MON': 1, 'TUE': 2, 'WED': 3, 'THU': 4, 'FRI': 5, 'SAT': 6, 'SUN': 0}
TIME_RE = re.compile(r'^\d{2}:\d{2}$')

# Section -> (printed zone label, minutes to add for Melbourne AEDT,
#             {point: offset override for the boundary-station dep}).
# Cook: westbound dep is WST, eastbound dep is CST. Broken Hill:
# the EST sections print Broken Hill in EST, the CST sections print
# its departure in EST (eastbound) / CST (westbound) — see docstring.
SECTIONS = {
    'SANTWA-001': ('CST', 30, {}),
    'SANTWA-100': ('CST', 30, {}),
    'SANTWA-200': ('CST', 30, {'Cook': 180}),
    'SANTWA-300': ('CST', 30, {}),
    'SANTWA-400': ('WST', 180, {}),
    'SANTWA-500': ('WST', 180, {'Cook': 30}),
    'NSW-SA-001': ('EST', 0, {}),
    'NSW-SA-100': ('EST', 0, {}),
    'NSW-SA-200': ('CST', 30, {}),
    'NSW-SA-300': ('CST', 30, {'Broken Hill': 0}),
}


def _tokens(line):
    return [(m.group(), (m.start() + m.end()) / 2)
            for m in re.finditer(r'\S+', line)]


def parse_section(section, points):
    """Parse one MTP section PDF (pdftotext -layout column assignment,
    same approach as build-freight-sydney-melbourne.py). Passenger
    trains excluded; only corridor timing points kept, dep preferred
    over arr at each point."""
    pdf = os.path.join(PDF_DIR, f'{section}.pdf')
    text = subprocess.run(['pdftotext', '-layout', pdf, '-'],
                          capture_output=True, text=True, check=True).stdout
    trains = []
    for page in text.split('\f'):
        lines = page.splitlines()
        head = next((i for i, l in enumerate(lines)
                     if l.startswith('TRAIN NO')), None)
        if head is None:
            continue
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
                'times': {},
                'arrTimes': {},
                'branch': None,
            })
        current = raw = None
        for l in lines[head + 7:]:
            if l.startswith('FORMS OR DESTINATION'):
                for j, toks in assign(l).items():
                    if page_trains[j] is not None:
                        page_trains[j]['destCode'] = toks[0]
                break
            m = re.match(r'^(.{0,32}?)\s{2,}(arr|dep)\b', l)
            if m:
                name = m.group(1).strip()
                if name:
                    current = ALIASES.get(name, name)
                    raw = name
                kind = m.group(2)
            elif re.match(r'^\s+(arr|dep)\b', l):
                kind = re.match(r'^\s+(arr|dep)\b', l).group(1)
                raw = current
            else:
                continue
            if current not in points and raw not in BRANCH_ROWS:
                continue
            for j, toks in assign(l, lambda t: bool(TIME_RE.match(t))).items():
                t = page_trains[j]
                if t is None:
                    continue
                if raw in BRANCH_ROWS and BRANCH_ROWS[raw]:
                    t['branch'] = BRANCH_ROWS[raw]
                if current not in points:
                    continue
                if kind == 'arr':
                    t['arrTimes'].setdefault(current, toks[0])
                prev = t['times'].get(current)
                if prev is None or kind == 'dep':
                    t['times'][current] = toks[0]
        trains.extend(t for t in page_trains if t and t['day'] in DAYS
                      and len(t['times']) >= 1)
    return trains


def load(section, points, prefix):
    trains = parse_section(section, points)
    zone = SECTIONS[section][0]
    with open(os.path.join(DATA, f'{prefix}-{section.split("-")[-1]}.json'),
              'w') as f:
        json.dump({'section': section, 'effective': EFFECTIVE,
                   'printedTimezone': zone, 'trains': trains}, f, indent=1)
    print(f'{section} ({zone}): {len(trains)} freight trains')
    return trains


# Arrival-time zone overrides at the timezone-boundary stations:
# arrival is printed in the arriving zone, departure in the departing
# zone (see docstring). Everywhere else arr and dep share the zone.
ARR_OVERRIDES = {
    'SANTWA-200': {'Cook': 30},    # arr CST, dep WST
    'SANTWA-400': {'Cook': 30},
    'SANTWA-500': {'Cook': 180},   # arr WST, dep CST
    'SANTWA-300': {'Cook': 180},
    'NSW-SA-300': {'Broken Hill': 30},  # arr CST, dep EST
}


def to_minutes(section, train):
    """Ordered [[point, minutes Melbourne AEDT]] unwrapped past
    midnight(s), applying the section zone + boundary overrides.
    A dwell of >= 20 min at a point keeps both its arrival and
    departure stops (same point twice) so the pin sits at the
    station instead of creeping towards it."""
    _, base, overrides = SECTIONS[section]
    arr_overrides = ARR_OVERRIDES.get(section, {})
    out, prev = [], None

    def unwrap(mins):
        if prev is not None:
            while mins < prev - 720:  # midnight wrap, not a dwell
                mins += 1440
        return mins

    for point, hhmm in train['times'].items():
        h, m = map(int, hhmm.split(':'))
        dep = unwrap(h * 60 + m + overrides.get(point, base))
        arr_hhmm = train.get('arrTimes', {}).get(point)
        if arr_hhmm and arr_hhmm != hhmm:
            ah, am = map(int, arr_hhmm.split(':'))
            arr = ah * 60 + am + arr_overrides.get(
                point, overrides.get(point, base))
            # Place the arrival just before the departure (same
            # unwrapping), and keep it only for a real dwell.
            while arr > dep:
                arr -= 1440
            while dep - arr > 720:
                arr += 1440
            if 20 <= dep - arr and (prev is None or arr >= prev):
                out.append([point, arr])
        out.append([point, dep])
        prev = dep
    return out


def stitch(legs):
    """Join section legs [(section, trains, boundary_point), ...] in
    travel order. A leg joins the next when the train number matches
    and the boundary-point time continues chronologically (smallest
    gap, -15 min to +18 h, allowing the next section's day to roll
    over). A boundary dwell >= 15 min keeps both stops (arrival and
    departure at the same point) so the pin sits at the station
    instead of creeping. Returns [(train, stops, nlegs)]."""
    first_section, first_trains, _ = legs[0]
    current = [(t, to_minutes(first_section, t), 1) for t in first_trains]
    for section, trains, boundary in legs[1:]:
        nxt = [(t, to_minutes(section, t)) for t in trains]
        used = set()
        joined = []
        for t, stops, n in current:
            match = None
            if stops and stops[-1][0] == boundary:
                for i, (u, ustops) in enumerate(nxt):
                    if i in used or u['no'] != t['no'] or not ustops \
                            or ustops[0][0] != boundary:
                        continue
                    # Leading boundary stops are [arr?, dep]; match on
                    # the departure (last of them).
                    k = 0
                    while k < len(ustops) and ustops[k][0] == boundary:
                        k += 1
                    dep2 = ustops[k - 1][1]
                    shift = round((stops[-1][1] - dep2) / 1440) * 1440
                    gap = dep2 + shift - stops[-1][1]
                    if -15 <= gap <= 18 * 60 and \
                            (match is None or gap < match[2]):
                        match = (i, shift, gap, k)
            if match is not None:
                i, shift, gap, k = match
                used.add(i)
                u, ustops = nxt[i]
                rest = [[p, m + shift] for p, m in ustops]
                # Drop the next leg's boundary arrival (already the
                # end of this leg); keep its departure only when it
                # is a real dwell after this leg's boundary stop.
                rest = rest[k:] if gap < 15 else rest[k - 1:]
                merged = dict(t)
                merged['branch'] = t.get('branch') or u.get('branch')
                joined.append((merged, stops + rest, n + 1))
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


def build(corridor, note, points, groups, dest_name):
    """groups: [(direction, stitched [(train, stops, nlegs)])]."""
    cum, total = {}, 0.0
    names = list(points)
    for a, b in zip(names, names[1:]):
        cum[a] = total
        total += hav_km(points[a], points[b])
    cum[names[-1]] = total
    paths, dropped, whyalla = [], 0, 0
    for direction, group in groups:
        for t, stops, nlegs in group:
            if t.get('branch') == 'Whyalla':
                whyalla += 1
                continue
            span = max(cum[p] for p, _ in stops) - \
                min(cum[p] for p, _ in stops)
            if len(stops) < 3 or span < 150:
                dropped += 1
                continue
            mins = [m for _, m in stops]
            assert mins == sorted(mins), (t['no'], t['day'], stops)
            assert mins[-1] - mins[0] < 96 * 60, (t['no'], stops)
            day = DAYS[t['day']]
            # Normalise a first stop past Melbourne midnight (evening
            # CST/WST departures) onto its Melbourne start day.
            while stops[0][1] >= 1440:
                stops = [[p, m - 1440] for p, m in stops]
                day = (day + 1) % 7
            paths.append({
                'no': t['no'], 'day': day,
                'operator': OPERATORS.get(t['operator'], t['operator']),
                'commodity': t['commodity'], 'lengthM': t.get('lengthM'),
                'direction': direction,
                'from': stops[0][0], 'to': stops[-1][0],
                'stops': stops,
            })
    paths.sort(key=lambda p: (p['day'], p['stops'][0][1], p['no']))
    out = {
        'corridor': corridor,
        'source': 'ARTC Master Train Plan, effective 15 November 2026',
        'effective': EFFECTIVE,
        'note': note,
        'points': points,
        'paths': paths,
    }
    dest = os.path.join(ROOT, 'public', dest_name)
    with open(dest, 'w') as f:
        json.dump(out, f, separators=(',', ':'))
    print(f'{corridor}: {len(paths)} paths kept, {dropped} short locals '
          f'dropped, {whyalla} Whyalla-branch excluded, '
          f'{os.path.getsize(dest) // 1024} KB -> {dest}')
    print('NOTE: now run scripts/build-freight-line.py to embed the '
          'corridor polyline')
    return paths


def main():
    os.makedirs(DATA, exist_ok=True)
    west = {s: load(s, WEST_POINTS, 'santwa') for s in
            ('SANTWA-001', 'SANTWA-100', 'SANTWA-200', 'SANTWA-300',
             'SANTWA-400', 'SANTWA-500')}
    bh = {s: load(s, BH_POINTS, 'nswsa') for s in
          ('NSW-SA-001', 'NSW-SA-100', 'NSW-SA-200', 'NSW-SA-300')}

    westbound = stitch([('SANTWA-001', west['SANTWA-001'], None),
                        ('SANTWA-200', west['SANTWA-200'], 'Spencer Junction'),
                        ('SANTWA-400', west['SANTWA-400'], 'Cook')])
    eastbound = stitch([('SANTWA-500', west['SANTWA-500'], None),
                        ('SANTWA-300', west['SANTWA-300'], 'Cook'),
                        ('SANTWA-100', west['SANTWA-100'], 'Spencer Junction')])
    build('Adelaide–Kalgoorlie (for Perth)',
          'Booked freight paths (timetable estimate). Freight may run '
          'early, late or not at all. Modelled Dry Creek (Adelaide) to '
          'Parkeston (Kalgoorlie); the Parkeston–Perth section is not '
          'in the ARTC Master Train Plan, so pins start/end at '
          'Parkeston. Times converted to Melbourne (AEDT) local; stops '
          'are [timing point, minutes since midnight on start day] and '
          'may exceed 1440 (about a two-day run).',
          WEST_POINTS,
          [('west', westbound), ('east', eastbound)],
          'freight-adelaide-kalgoorlie.json')

    bh_west = stitch([('NSW-SA-001', bh['NSW-SA-001'], None),
                      ('NSW-SA-200', bh['NSW-SA-200'], 'Broken Hill')])
    bh_east = stitch([('NSW-SA-300', bh['NSW-SA-300'], None),
                      ('NSW-SA-100', bh['NSW-SA-100'], 'Broken Hill')])
    build('Sydney–Adelaide via Broken Hill',
          'Booked freight paths (timetable estimate). Freight may run '
          'early, late or not at all. Modelled Cootamundra West to '
          'Crystal Brook; Sydney–Cootamundra and Crystal Brook–'
          'Adelaide are connecting corridors modelled separately. '
          'Times converted to Melbourne (AEDT) local; stops are '
          '[timing point, minutes since midnight on start day] and '
          'may exceed 1440.',
          BH_POINTS,
          [('west', bh_west), ('east', bh_east)],
          'freight-broken-hill.json')


if __name__ == '__main__':
    main()
