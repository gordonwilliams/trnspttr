#!/usr/bin/env python3
"""Build Vic freight (2016) corridor data from Gordon's uploaded PDF.

Source: V/Line Operations Department, Network Service Plan - Freight
Schedules, effective 04/07/2016, supplied by Gordon 2026-12-29:
"Central Eastbound" (CE1-CE3), then "Central Westbound" (CW1-CW4)
and "North Western Down" (NW1) added the same day. No newer public edition found (the same
2016 PDF is hosted on corporate.vline.com.au). Gordon's lineside
observations over recent years suggest the Pakenham timing of 9475 is
still similar, so the routes ship clearly labelled as a 2016 timetable.

Only clear scheduled paths are included, grouped into three corridors
that each follow one rail line (the client interpolates pins along a
single polyline per corridor, built by build-freight-line.py):
  - Melbourne-Gippsland: Qube 9475/9476 Maryvale paper train, daily.
    The PDFs stop at Pakenham ("To MPM" / from Pakenham), so at
    Gordon's request (2026-12-29) Pakenham<->Maryvale paper mill is
    ESTIMATED from distance/speed and labelled as such: Pakenham
    (56.9 km) to Maryvale Junction (148.3 km) plus ~5 km siding to
    the mill is ~96 km; at ~52 km/h average (80 km/h line speed,
    freight pathing/loops, slow siding) that is ~110 min, with
    intermediate times proportional to chainage. 9475 arrives mill
    ~22:50 Mon-Fri / 22:46 weekends; 9476 leaves mill ~11:13 /
    11:30 to make Pakenham 13:03 / 13:20.
  - Craigieburn-Brooklyn Hanson: Qube 9342, Mon-Fri + Sat.
  - Craigieburn-Melbourne Port: 9372/9306/9374, weekday evenings.
Excluded: as-required paths (9142, 0082/0086, 9141, 0081/0085),
9072/9371/9373 (cancelled/blank in this edition), if-required days,
loco moves (0101) and short terminal hops (0341, 9543).

Run: python3 scripts/build-freight-vic-2016.py
Then: python3 scripts/build-freight-line.py vic-gippsland-2016 (etc.)
"""
import json
import os

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public')
SOURCE = ('V/Line Network Service Plan freight schedules, '
          'effective 4 July 2016 — 2016 timetable, times may have changed')
GIPPSLAND_SOURCE = (SOURCE + "; Gordon's lineside observations suggest "
                    'the Pakenham timing is still similar. Times '
                    'beyond Pakenham to/from Maryvale paper mill are '
                    'estimated from distance and average speed '
                    '(~96 km, ~110 min) — they are not in the '
                    '2016 PDF')
NOTE = ('Booked paths from a 2016 timetable (estimate). Freight may run '
        'early, late or not at all; times may have changed since 2016. '
        'Stops are [timing point, minutes since midnight on start day].')


def hm(s):
    return int(s[:2]) * 60 + int(s[2:])


def path(no, days, operator, commodity, frm, to, stops, direction='east'):
    # Times past midnight on the start day use 24xx+ (e.g. '2506' =
    # 01:06 next day) so overnight paths interpolate correctly.
    return [{'no': no, 'day': d, 'operator': operator,
             'commodity': commodity, 'lengthM': None,
             'from': frm, 'to': to, 'direction': direction,
             'stops': [[name, hm(t)] for name, t in stops]}
            for d in days]


CORRIDORS = {
    'freight-vic-gippsland-2016.json': {
        'corridor': 'Melbourne–Gippsland (Maryvale paper train, 2016)',
        'source': GIPPSLAND_SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Westgate Port Siding': [-37.8260, 144.9080],
            'Dynon': [-37.8075, 144.9335],
            'Flinders Street': [-37.8183, 144.9671],
            'Richmond Junction': [-37.8260, 144.9890],
            'Caulfield': [-37.8770, 145.0420],
            'Oakleigh': [-37.9000, 145.0890],
            'Westall': [-37.9340, 145.1390],
            'Dandenong': [-37.9890, 145.2140],
            'Berwick': [-38.0410, 145.3470],
            'Pakenham': [-38.0770, 145.4840],
            # Estimated extension Pakenham -> Maryvale paper mill
            # (see header). Coords are station/junction locations;
            # build-freight-line.py projects them onto the track,
            # including the Maryvale siding in the gippsland geometry.
            'Nar Nar Goon': [-38.0814, 145.5690],
            'Garfield': [-38.0830, 145.6190],
            'Bunyip': [-38.0989, 145.7194],
            'Drouin': [-38.1350, 145.8560],
            'Warragul': [-38.1646, 145.9324],
            'Yarragon': [-38.2033, 146.0674],
            'Trafalgar': [-38.2100, 146.1530],
            'Moe': [-38.1770, 146.2620],
            'Morwell': [-38.2370, 146.3990],
            'Maryvale Junction': [-38.2300, 146.4420],
            'Maryvale paper mill': [-38.1870, 146.4470],
        },
        'paths': (
            path('9475', [1, 2, 3, 4, 5], 'Qube', 'Paper products',
                 'Dynon', 'Maryvale paper mill', [
                     ('Dynon', '1915'), ('Flinders Street', '1937'),
                     ('Caulfield', '2002'), ('Oakleigh', '2010'),
                     ('Westall', '2018'), ('Dandenong', '2030'),
                     ('Berwick', '2045'), ('Pakenham', '2100'),
                     # Estimated beyond Pakenham (not in PDF):
                     ('Nar Nar Goon', '2109'), ('Garfield', '2114'),
                     ('Bunyip', '2124'), ('Drouin', '2138'),
                     ('Warragul', '2147'), ('Yarragon', '2201'),
                     ('Trafalgar', '2210'), ('Moe', '2223'),
                     ('Morwell', '2242'),
                     ('Maryvale Junction', '2244'),
                     ('Maryvale paper mill', '2250')])
            + path('9475', [6, 0], 'Qube', 'Paper products',
                   'Dynon', 'Maryvale paper mill', [
                       ('Dynon', '1940'), ('Flinders Street', '1955'),
                       ('Caulfield', '2014'), ('Oakleigh', '2022'),
                       ('Westall', '2028'), ('Dandenong', '2036'),
                       ('Berwick', '2046'), ('Pakenham', '2056'),
                       # Estimated beyond Pakenham (not in PDF):
                       ('Nar Nar Goon', '2105'), ('Garfield', '2110'),
                       ('Bunyip', '2120'), ('Drouin', '2134'),
                       ('Warragul', '2143'), ('Yarragon', '2157'),
                       ('Trafalgar', '2206'), ('Moe', '2219'),
                       ('Morwell', '2238'),
                       ('Maryvale Junction', '2240'),
                       ('Maryvale paper mill', '2246')])
            # Return working 9476 ex Maryvale (Central Westbound CW1,
            # CW3 Sat, CW4 Sun). PDF starts at Pakenham; times before
            # Pakenham are the same distance/speed estimate in
            # reverse (~110 min mill -> Pakenham).
            + path('9476', [1, 2, 3, 4, 5], 'Qube', 'Paper products',
                   'Maryvale paper mill', 'Westgate Port Siding', [
                       # Estimated mill -> Pakenham (not in PDF):
                       ('Maryvale paper mill', '1113'),
                       ('Maryvale Junction', '1119'),
                       ('Morwell', '1121'), ('Moe', '1140'),
                       ('Trafalgar', '1153'), ('Yarragon', '1202'),
                       ('Warragul', '1216'), ('Drouin', '1225'),
                       ('Bunyip', '1239'), ('Garfield', '1249'),
                       ('Nar Nar Goon', '1254'),
                       ('Pakenham', '1303'), ('Berwick', '1316'),
                       ('Dandenong', '1329'), ('Westall', '1340'),
                       ('Oakleigh', '1347'), ('Caulfield', '1356'),
                       ('Richmond Junction', '1408'),
                       ('Flinders Street', '1413'), ('Dynon', '1425'),
                       ('Dynon', '1505'),
                       ('Westgate Port Siding', '1520')], 'west')
            + path('9476', [6, 0], 'Qube', 'Paper products',
                   'Maryvale paper mill', 'Westgate Port Siding', [
                       # Estimated mill -> Pakenham (not in PDF):
                       ('Maryvale paper mill', '1130'),
                       ('Maryvale Junction', '1136'),
                       ('Morwell', '1138'), ('Moe', '1157'),
                       ('Trafalgar', '1210'), ('Yarragon', '1219'),
                       ('Warragul', '1233'), ('Drouin', '1242'),
                       ('Bunyip', '1256'), ('Garfield', '1306'),
                       ('Nar Nar Goon', '1311'),
                       ('Pakenham', '1320'), ('Berwick', '1332'),
                       ('Dandenong', '1346'), ('Westall', '1357'),
                       ('Oakleigh', '1404'), ('Caulfield', '1413'),
                       ('Richmond Junction', '1426'),
                       ('Flinders Street', '1430'), ('Dynon', '1445'),
                       ('Dynon', '1525'),
                       ('Westgate Port Siding', '1540')], 'west')
        ),
    },
    'freight-vic-brooklyn-2016.json': {
        'corridor': 'Craigieburn–Brooklyn Hanson (2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Craigieburn': [-37.6020, 144.9420],
            'Somerton': [-37.6303, 144.9371],
            'Broadmeadows': [-37.6825, 144.9215],
            'Jacana': [-37.6972, 144.9142],
            'Albion': [-37.7790, 144.8260],
            'Sunshine': [-37.7880, 144.8320],
            'Brooklyn Hanson Siding': [-37.8230, 144.8440],
        },
        'paths': (
            path('9342', [1, 2, 3, 4, 5], 'Qube',
                 'Freight to Hanson siding',
                 'Craigieburn', 'Brooklyn Hanson Siding', [
                     ('Craigieburn', '1433'), ('Somerton', '1438'),
                     ('Broadmeadows', '1446'), ('Jacana', '1448'),
                     ('Albion', '1508'), ('Sunshine', '1511'),
                     ('Brooklyn Hanson Siding', '1530')])
            + path('9342', [6], 'Qube', 'Freight to Hanson siding',
                   'Craigieburn', 'Brooklyn Hanson Siding', [
                       ('Craigieburn', '1313'), ('Somerton', '1318'),
                       ('Broadmeadows', '1322'), ('Jacana', '1323'),
                       ('Albion', '1343'), ('Sunshine', '1346'),
                       ('Brooklyn Hanson Siding', '1405')])
            # Return workings ex Brooklyn Hanson (CW1/CW2/CW3).
            # 9341 is Mon scheduled (Tue-Fri only if required, so
            # those days are not shown); 9345 Mon-Fri + Sat evenings.
            + path('9341', [1], 'Qube', 'Freight from Hanson siding',
                   'Brooklyn Hanson Siding', 'Craigieburn', [
                       ('Brooklyn Hanson Siding', '0930'),
                       ('Sunshine', '0953'), ('Albion', '0956'),
                       ('Jacana', '1016'), ('Broadmeadows', '1018'),
                       ('Somerton', '1021'), ('Craigieburn', '1025')],
                   'west')
            + path('9341', [6], 'Qube', 'Freight from Hanson siding',
                   'Brooklyn Hanson Siding', 'Craigieburn', [
                       ('Brooklyn Hanson Siding', '0925'),
                       ('Sunshine', '0948'), ('Albion', '0951'),
                       ('Jacana', '1011'), ('Broadmeadows', '1013'),
                       ('Somerton', '1016'), ('Craigieburn', '1020')],
                   'west')
            + path('9345', [1, 2, 3, 4, 5], 'Qube',
                   'Freight from Hanson siding',
                   'Brooklyn Hanson Siding', 'Craigieburn', [
                       ('Brooklyn Hanson Siding', '2000'),
                       ('Sunshine', '2020'), ('Albion', '2025'),
                       ('Jacana', '2040'), ('Broadmeadows', '2047'),
                       ('Somerton', '2052'), ('Craigieburn', '2057')],
                   'west')
            + path('9345', [6], 'Qube', 'Freight from Hanson siding',
                   'Brooklyn Hanson Siding', 'Craigieburn', [
                       ('Brooklyn Hanson Siding', '1820'),
                       ('Sunshine', '1840'), ('Albion', '1845'),
                       ('Jacana', '1905'), ('Broadmeadows', '1910'),
                       ('Somerton', '1915'), ('Craigieburn', '1921')],
                   'west')
        ),
    },
    'freight-vic-port-2016.json': {
        'corridor': 'Craigieburn–Melbourne Port (2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Craigieburn': [-37.6020, 144.9420],
            'Somerton': [-37.6303, 144.9371],
            'Broadmeadows': [-37.6825, 144.9215],
            'Jacana': [-37.6972, 144.9142],
            'Albion': [-37.7790, 144.8260],
            'Sunshine': [-37.7880, 144.8320],
            'Tottenham Junction': [-37.7993, 144.8632],
            'West Footscray Junction': [-37.8010, 144.8930],
            'Sims Street Junction': [-37.8090, 144.9140],
            'South Dynon Junction': [-37.8120, 144.9250],
            'Appleton Dock Junction': [-37.8240, 144.9200],
            'Appleton Dock': [-37.8290, 144.9130],
            'Westgate Port Siding': [-37.8260, 144.9080],
        },
        'paths': (
            path('9372', [1, 3, 5], 'Qube', 'Port freight',
                 'Craigieburn', 'Westgate Port Siding', [
                     ('Craigieburn', '1901'), ('Somerton', '1905'),
                     ('Broadmeadows', '1910'), ('Jacana', '1912'),
                     ('Albion', '1932'), ('Sunshine', '1935'),
                     ('Tottenham Junction', '1945'),
                     ('West Footscray Junction', '1950'),
                     ('Sims Street Junction', '1958'),
                     ('South Dynon Junction', '2000'),
                     ('Appleton Dock Junction', '2008'),
                     ('Westgate Port Siding', '2010')])
            + path('9306', [1, 3, 5], 'Pacific National', 'Port freight',
                   'Craigieburn', 'Appleton Dock', [
                       ('Craigieburn', '2025'), ('Somerton', '2028'),
                       ('Broadmeadows', '2033'), ('Jacana', '2041'),
                       ('Albion', '2055'), ('Sunshine', '2057'),
                       ('Tottenham Junction', '2105'),
                       ('West Footscray Junction', '2110'),
                       ('Sims Street Junction', '2120'),
                       ('South Dynon Junction', '2122'),
                       ('Appleton Dock Junction', '2127'),
                       ('Appleton Dock', '2130')])
            + path('9374', [2, 4], 'Qube', 'Port freight',
                   'Craigieburn', 'Westgate Port Siding', [
                       ('Craigieburn', '2004'), ('Somerton', '2008'),
                       ('Broadmeadows', '2013'), ('Jacana', '2042'),
                       ('Albion', '2102'), ('Sunshine', '2105'),
                       ('Tottenham Junction', '2115'),
                       ('West Footscray Junction', '2120'),
                       ('Sims Street Junction', '2128'),
                       ('South Dynon Junction', '2130'),
                       ('Appleton Dock Junction', '2135'),
                       ('Westgate Port Siding', '2140')])
            # Return workings ex port (CW1/CW2/CW3/CW4): 9375
            # Tue/Thu + Sat after midnight, 9305 Tue/Thu + Sun.
            + path('9375', [2, 4, 6], 'Qube', 'Port freight',
                   'Westgate Port Siding', 'Craigieburn', [
                       ('Westgate Port Siding', '0001'),
                       ('Appleton Dock Junction', '0004'),
                       ('South Dynon Junction', '0007'),
                       ('Sims Street Junction', '0010'),
                       ('West Footscray Junction', '0020'),
                       ('Tottenham Junction', '0030'),
                       ('Sunshine', '0035'), ('Albion', '0039'),
                       ('Jacana', '0106'), ('Broadmeadows', '0110'),
                       ('Somerton', '0113'), ('Craigieburn', '0118')],
                   'west')
            + path('9305', [2, 4], 'Pacific National', 'Port freight',
                   'Appleton Dock', 'Craigieburn', [
                       ('Appleton Dock', '1930'),
                       ('Appleton Dock Junction', '1932'),
                       ('South Dynon Junction', '1935'),
                       ('Sims Street Junction', '1940'),
                       ('West Footscray Junction', '1950'),
                       ('Tottenham Junction', '2000'),
                       ('Sunshine', '2007'), ('Albion', '2010'),
                       ('Jacana', '2030'), ('Broadmeadows', '2032'),
                       ('Somerton', '2037'), ('Craigieburn', '2042')],
                   'west')
            + path('9305', [0], 'Pacific National', 'Port freight',
                   'Appleton Dock', 'Craigieburn', [
                       ('Appleton Dock', '1950'),
                       ('Appleton Dock Junction', '1952'),
                       ('South Dynon Junction', '1955'),
                       ('Sims Street Junction', '2000'),
                       ('West Footscray Junction', '2010'),
                       ('Tottenham Junction', '2020'),
                       ('Sunshine', '2025'), ('Albion', '2030'),
                       ('Jacana', '2050'), ('Broadmeadows', '2053'),
                       ('Somerton', '2056'), ('Craigieburn', '2103')],
                   'west')
        ),
    },
    'freight-vic-sunbury-2016.json': {
        'corridor': 'Melbourne–Sunbury (2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Westgate Port Siding': [-37.8260, 144.9080],
            'Appleton Dock Junction': [-37.8240, 144.9200],
            'South Dynon Junction': [-37.8120, 144.9250],
            'Sims Street Junction': [-37.8090, 144.9140],
            'West Footscray Junction': [-37.8010, 144.8930],
            'Tottenham Junction': [-37.7993, 144.8632],
            'Sunshine': [-37.7880, 144.8320],
            'Albion': [-37.7790, 144.8260],
            'Sydenham': [-37.6990, 144.7770],
            'Sunbury': [-37.5790, 144.7280],
        },
        'paths': (
            # 9073 Qube Mon/Wed/Fri after midnight (CW1), shown to
            # Sunbury; the PDF continues beyond (To DQR).
            path('9073', [1, 3, 5], 'Qube', 'Freight',
                 'Westgate Port Siding', 'Sunbury (and beyond)', [
                     ('Westgate Port Siding', '0115'),
                     ('Appleton Dock Junction', '0117'),
                     ('South Dynon Junction', '0123'),
                     ('Sims Street Junction', '0125'),
                     ('West Footscray Junction', '0135'),
                     ('Tottenham Junction', '0145'),
                     ('Sunshine', '0150'), ('Albion', '0153'),
                     ('Sydenham', '0206'), ('Sunbury', '0219')], 'west')
        ),
    },
    'freight-vic-werribee-2016.json': {
        'corridor': 'Melbourne–Werribee (2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Appleton Dock': [-37.8290, 144.9130],
            'Appleton Dock Junction': [-37.8240, 144.9200],
            'South Dynon Junction': [-37.8120, 144.9250],
            'Sims Street Junction': [-37.8090, 144.9140],
            'West Footscray Junction': [-37.8010, 144.8930],
            'Tottenham Junction': [-37.7993, 144.8632],
            'Brooklyn': [-37.8150, 144.8450],
            'Newport': [-37.8430, 144.8820],
            'Altona Junction': [-37.8550, 144.8670],
            'Laverton': [-37.8640, 144.7720],
            'Werribee': [-37.9000, 144.6600],
        },
        'paths': (
            # 9203 PN Mon-Fri + 9201 PN Sat (CW1/CW3), shown to
            # Werribee; PDF continues beyond. 9101 also passes this
            # way but is in the Merbein corridor, not duplicated here.
            path('9203', [1, 2, 3, 4, 5], 'Pacific National',
                 'Port freight', 'Appleton Dock',
                 'Werribee (and beyond)', [
                     ('Appleton Dock', '0310'),
                     ('Appleton Dock Junction', '0312'),
                     ('South Dynon Junction', '0315'),
                     ('Sims Street Junction', '0317'),
                     ('West Footscray Junction', '0325'),
                     ('Tottenham Junction', '0335'),
                     ('Brooklyn', '0339'), ('Newport', '0344'),
                     ('Altona Junction', '0347'),
                     ('Laverton', '0352'), ('Werribee', '0400')],
                 'west')
            + path('9201', [6], 'Pacific National', 'Port freight',
                   'Appleton Dock', 'Werribee (and beyond)', [
                       ('Appleton Dock', '1150'),
                       ('Appleton Dock Junction', '1152'),
                       ('South Dynon Junction', '1200'),
                       ('Sims Street Junction', '1205'),
                       ('West Footscray Junction', '1215'),
                       ('Tottenham Junction', '1225'),
                       ('Brooklyn', '1230'), ('Newport', '1240'),
                       ('Altona Junction', '1244'),
                       ('Laverton', '1251'), ('Werribee', '1302')],
                   'west')
        ),
    },
    'freight-vic-westall-craigieburn-2016.json': {
        'corridor': 'Westall–Craigieburn (2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Westall': [-37.9340, 145.1390],
            'Oakleigh': [-37.9000, 145.0890],
            'Caulfield': [-37.8770, 145.0420],
            'Richmond Junction': [-37.8260, 144.9890],
            'Flinders Street': [-37.8183, 144.9671],
            'Southern Cross': [-37.8180, 144.9520],
            'North Melbourne': [-37.8070, 144.9410],
            'Kensington': [-37.7940, 144.9270],
            'Essendon': [-37.7560, 144.9150],
            'Broadmeadows': [-37.6825, 144.9215],
            'Somerton': [-37.6303, 144.9371],
            'Craigieburn': [-37.6020, 144.9420],
        },
        'paths': (
            # 9343 Qube Tue-Fri ex Westall Apex Siding (CW1).
            path('9343', [2, 3, 4, 5], 'Qube', 'Freight',
                 'Westall Apex Siding', 'Craigieburn', [
                     ('Westall', '1010'), ('Oakleigh', '1019'),
                     ('Caulfield', '1026'),
                     ('Richmond Junction', '1039'),
                     ('Flinders Street', '1044'),
                     ('Southern Cross', '1049'),
                     ('North Melbourne', '1053'),
                     ('Kensington', '1057'), ('Essendon', '1102'),
                     ('Broadmeadows', '1115'), ('Somerton', '1118'),
                     ('Craigieburn', '1122')], 'west')
        ),
    },
    'freight-vic-merbein-2016.json': {
        'corridor': 'Melbourne–Merbein (Mildura line, 2016)',
        'source': SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Appleton Dock': [-37.8290, 144.9130],
            'Appleton Dock Junction': [-37.8240, 144.9200],
            'South Dynon Junction': [-37.8120, 144.9250],
            'Sims Street Junction': [-37.8090, 144.9140],
            'West Footscray Junction': [-37.8010, 144.8930],
            'Tottenham Junction': [-37.7993, 144.8632],
            'Brooklyn': [-37.8150, 144.8450],
            'Newport': [-37.8430, 144.8820],
            'Laverton': [-37.8640, 144.7720],
            'Werribee': [-37.9000, 144.6600],
            'North Geelong': [-38.1280, 144.3500],
            'North Geelong Yard': [-38.1220, 144.3380],
            'Batesford': [-38.0650, 144.2450],
            'Gheringhap': [-38.0600, 144.2200],
            'Lethbridge': [-37.9200, 144.1000],
            'Meredith': [-37.8450, 144.0150],
            'Lal Lal': [-37.6600, 144.0450],
            'Warrenheip': [-37.5750, 143.9600],
            'Ballarat': [-37.5580, 143.8590],
            'Maryborough': [-37.0470, 143.7370],
            'Dunolly': [-36.8620, 143.7330],
            'Emu': [-36.7300, 143.3600],
            'Sutherland': [-36.5500, 143.0500],
            'Donald': [-36.3700, 142.9780],
            'Watchem': [-36.1800, 142.9150],
            'Birchip': [-35.9830, 142.9150],
            'Curyo': [-35.8300, 142.8000],
            'Woomelang': [-35.6840, 142.6700],
            'Gama': [-35.5600, 142.5350],
            'Speed': [-35.4140, 142.4120],
            'Ouyen': [-35.0700, 142.3150],
            'Hattah': [-34.7650, 142.2750],
            'Carwarp': [-34.5600, 142.1550],
            'Yatpool': [-34.4650, 142.1400],
            'Mildura': [-34.1850, 142.1600],
            'Merbein': [-34.1650, 142.0550],
        },
        'paths': (
            # PN 9101 (North Western Down NW1 + CW2): Mon 19:00 ex
            # Appleton Dock, Wed/Fri 21:00, via North Geelong,
            # Ballarat, Maryborough, Donald, Ouyen, Mildura to
            # Merbein next morning. 9141 as-required excluded.
            path('9101', [1], 'Pacific National', 'Mildura line freight',
                 'Appleton Dock', 'Merbein', [
                     ('Appleton Dock', '1900'),
                     ('Appleton Dock Junction', '1902'),
                     ('South Dynon Junction', '1905'),
                     ('Sims Street Junction', '1907'),
                     ('West Footscray Junction', '1917'),
                     ('Tottenham Junction', '1927'),
                     ('Brooklyn', '1932'), ('Newport', '1940'),
                     ('Laverton', '1949'), ('Werribee', '1957'),
                     ('North Geelong', '2030'),
                     ('North Geelong Yard', '2035'),
                     ('North Geelong Yard', '2051'),
                     ('Batesford', '2102'), ('Gheringhap', '2104'),
                     ('Lethbridge', '2115'), ('Meredith', '2130'),
                     ('Lal Lal', '2150'), ('Warrenheip', '2200'),
                     ('Ballarat', '2211'), ('Maryborough', '2314'),
                     ('Maryborough', '2319'), ('Dunolly', '2341'),
                     ('Emu', '2411'), ('Sutherland', '2446'),
                     ('Donald', '2514'), ('Donald', '2547'),
                     ('Watchem', '2619'), ('Birchip', '2640'),
                     ('Curyo', '2701'), ('Woomelang', '2719'),
                     ('Gama', '2741'), ('Speed', '2758'),
                     ('Ouyen', '2833'), ('Ouyen', '2838'),
                     ('Hattah', '2905'), ('Carwarp', '2934'),
                     ('Yatpool', '2947'), ('Mildura', '3006'),
                     ('Merbein', '3025')], 'west')
            + path('9101', [3, 5], 'Pacific National',
                   'Mildura line freight', 'Appleton Dock', 'Merbein', [
                       ('Appleton Dock', '2100'),
                       ('Appleton Dock Junction', '2102'),
                       ('South Dynon Junction', '2105'),
                       ('Sims Street Junction', '2107'),
                       ('West Footscray Junction', '2117'),
                       ('Tottenham Junction', '2127'),
                       ('Brooklyn', '2132'), ('Newport', '2142'),
                       ('Laverton', '2151'), ('Werribee', '2159'),
                       ('North Geelong', '2232'),
                       ('North Geelong Yard', '2237'),
                       ('North Geelong Yard', '2251'),
                       ('Batesford', '2302'), ('Gheringhap', '2304'),
                       ('Lethbridge', '2315'), ('Meredith', '2330'),
                       ('Lal Lal', '2350'), ('Warrenheip', '2359'),
                       ('Ballarat', '2411'), ('Maryborough', '2514'),
                       ('Maryborough', '2519'), ('Dunolly', '2541'),
                       ('Emu', '2611'), ('Sutherland', '2646'),
                       ('Donald', '2714'), ('Donald', '2747'),
                       ('Watchem', '2819'), ('Birchip', '2840'),
                       ('Curyo', '2901'), ('Woomelang', '2919'),
                       ('Gama', '2941'), ('Speed', '2958'),
                       ('Ouyen', '3033'), ('Ouyen', '3038'),
                       ('Hattah', '3105'), ('Carwarp', '3134'),
                       ('Yatpool', '3147'), ('Mildura', '3206'),
                       ('Merbein', '3225')],
                   'west')
        ),
    },
}

for filename, data in CORRIDORS.items():
    # Preserve line/pointKm if build-freight-line.py already ran.
    out = os.path.join(ROOT, filename)
    if os.path.exists(out):
        with open(out) as f:
            old = json.load(f)
        for key in ('line', 'pointKm', 'lineKm'):
            if key in old:
                data[key] = old[key]
    with open(out, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print(filename, len(data['paths']), 'weekly paths')
