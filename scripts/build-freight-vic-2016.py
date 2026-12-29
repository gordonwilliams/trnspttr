#!/usr/bin/env python3
"""Build Vic freight (2016) corridor data from Gordon's uploaded PDF.

Source: V/Line Operations Department, Network Service Plan - Freight
Schedules, "Central Eastbound", effective 04/07/2016 (pages CE1-CE3),
supplied by Gordon 2026-12-29. No newer public edition found (the same
2016 PDF is hosted on corporate.vline.com.au). Gordon's lineside
observations over recent years suggest the Pakenham timing of 9475 is
still similar, so the routes ship clearly labelled as a 2016 timetable.

Only clear scheduled paths are included, grouped into three corridors
that each follow one rail line (the client interpolates pins along a
single polyline per corridor, built by build-freight-line.py):
  - Melbourne-Gippsland: Qube 9475 Maryvale paper train, daily.
    The PDF ends at Pakenham ("To MPM"); no times beyond are invented.
  - Craigieburn-Brooklyn Hanson: Qube 9342, Mon-Fri + Sat.
  - Craigieburn-Melbourne Port: 9372/9306/9374, weekday evenings.
Excluded: as-required paths (9142, 0082/0086), 9072 (marked CANCELLED
in this edition), and short terminal hops that terminate at
Dynon/Westgate/Appleton Dock without a distinct corridor.

Run: python3 scripts/build-freight-vic-2016.py
Then: python3 scripts/build-freight-line.py vic-gippsland-2016 (etc.)
"""
import json
import os

ROOT = os.path.join(os.path.dirname(__file__), '..', 'public')
SOURCE = ('V/Line Network Service Plan freight schedules, '
          'effective 4 July 2016 — 2016 timetable, times may have changed')
GIPPSLAND_SOURCE = (SOURCE + "; Gordon's lineside observations suggest "
                    'the Pakenham timing is still similar')
NOTE = ('Booked paths from a 2016 timetable (estimate). Freight may run '
        'early, late or not at all; times may have changed since 2016. '
        'Stops are [timing point, minutes since midnight on start day].')


def hm(s):
    return int(s[:2]) * 60 + int(s[2:])


def path(no, days, operator, commodity, frm, to, stops):
    return [{'no': no, 'day': d, 'operator': operator,
             'commodity': commodity, 'lengthM': None,
             'from': frm, 'to': to, 'direction': 'east',
             'stops': [[name, hm(t)] for name, t in stops]}
            for d in days]


CORRIDORS = {
    'freight-vic-gippsland-2016.json': {
        'corridor': 'Melbourne–Gippsland (Maryvale paper train, 2016)',
        'source': GIPPSLAND_SOURCE,
        'effective': '2016-07-04',
        'note': NOTE,
        'points': {
            'Dynon': [-37.8075, 144.9335],
            'Flinders Street': [-37.8183, 144.9671],
            'Caulfield': [-37.8770, 145.0420],
            'Oakleigh': [-37.9000, 145.0890],
            'Westall': [-37.9340, 145.1390],
            'Dandenong': [-37.9890, 145.2140],
            'Berwick': [-38.0410, 145.3470],
            'Pakenham': [-38.0770, 145.4840],
        },
        'paths': (
            path('9475', [1, 2, 3, 4, 5], 'Qube', 'Paper products',
                 'Dynon', 'Maryvale (via Pakenham)', [
                     ('Dynon', '1915'), ('Flinders Street', '1937'),
                     ('Caulfield', '2002'), ('Oakleigh', '2010'),
                     ('Westall', '2018'), ('Dandenong', '2030'),
                     ('Berwick', '2045'), ('Pakenham', '2100')])
            + path('9475', [6, 0], 'Qube', 'Paper products',
                   'Dynon', 'Maryvale (via Pakenham)', [
                       ('Dynon', '1940'), ('Flinders Street', '1955'),
                       ('Caulfield', '2014'), ('Oakleigh', '2022'),
                       ('Westall', '2028'), ('Dandenong', '2036'),
                       ('Berwick', '2046'), ('Pakenham', '2056')])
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
