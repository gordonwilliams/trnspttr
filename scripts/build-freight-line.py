#!/usr/bin/env python3
"""Build a freight corridor polyline (Melbourne–Adelaide / Sydney–Melbourne).

Freight pins used to interpolate in a straight line between distant
timing points (e.g. Gheringhap→Maroona), which cut across country and
sat kilometres off the railway where no snap geometry was loaded.
Instead, embed the actual rail line in the freight data: shortest path
through the bundled OpenStreetMap rail geometry graph between each pair
of consecutive timing points, simplified, with each timing point's
arc-length (km) along the line. The app then interpolates along the
polyline by time fraction and draws it dashed when the corridor is
ticked.

Run after the corridor's build script and after refreshing geometry:
  python3 scripts/build-freight-line.py [melbourne-adelaide|sydney-melbourne]
"""
import heapq
import json
import math
import os
import sys

ROOT = os.path.join(os.path.dirname(__file__), '..')
CORRIDORS = {
    'melbourne-adelaide': (
        'freight-melbourne-adelaide.json',
        ['melbourne', 'geelong', 'gheringhap', 'ballarat', 'westvic',
         'savic', 'adelaide']),
    'sydney-melbourne': (
        'freight-sydney-melbourne.json',
        ['melbourne', 'seymour', 'riverina1', 'riverina2',
         'southernhighlands', 'macarthur', 'sydney']),
    # Vic freight from the 2016 V/Line Central Eastbound schedules
    # (scripts/build-freight-vic-2016.py).
    'vic-gippsland-2016': (
        'freight-vic-gippsland-2016.json', ['melbourne', 'gippsland']),
    'vic-brooklyn-2016': (
        'freight-vic-brooklyn-2016.json', ['melbourne']),
    'vic-port-2016': (
        'freight-vic-port-2016.json', ['melbourne']),
    'vic-sunbury-2016': (
        'freight-vic-sunbury-2016.json', ['melbourne']),
    'vic-werribee-2016': (
        'freight-vic-werribee-2016.json', ['melbourne', 'geelong']),
    'vic-westall-craigieburn-2016': (
        'freight-vic-westall-craigieburn-2016.json', ['melbourne']),
    'vic-merbein-2016': (
        'freight-vic-merbein-2016.json',
        ['melbourne', 'geelong', 'gheringhap', 'ballarat',
         'northwest1', 'northwest2', 'northwest3']),
    # Maroona–Portland (2026-12-29): MTP section 600/601 is blank
    # (no booked paths), but the corridor line is still embedded.
    # portland1/portland2 are the Maroona–Hamilton / Hamilton–
    # Portland geometry chunks (westvic/gheringhap only reach
    # Willaura, warnambool starts east of Hamilton).
    'maroona-portland': (
        'freight-maroona-portland.json', ['portland1', 'portland2']),
    # Sydney-Brisbane + Hunter Valley freight (2026-12-29,
    # scripts/build-freight-north.py). hunterwest1-3 cover
    # Muswellbrook-Gulgong-Dubbo-Narromine-Parkes and moree1-3
    # Muswellbrook-Werris Creek-Narrabri-Moree, which the hunter
    # region (east of Muswellbrook) does not reach.
    'sydney-brisbane': (
        'freight-sydney-brisbane.json',
        ['newcastle', 'hunter', 'northcoast1', 'northcoast2',
         'northcoast3', 'northcoast4', 'brisbane']),
    'hunter-valley': (
        'freight-hunter-valley.json',
        ['newcastle', 'hunter', 'hunterwest1', 'hunterwest2',
         'hunterwest3', 'narromine1']),
    'hunter-moree': (
        'freight-hunter-moree.json', ['moree1', 'moree2', 'moree3']),
    # Western freight (2026-12-29, scripts/build-freight-west.py):
    # Adelaide–Kalgoorlie (Dry Creek–Spencer Junction–Cook–
    # Parkeston) and Sydney–Adelaide via Broken Hill (modelled
    # Cootamundra West–Crystal Brook). sa-north1-4 / nullarbor1-6
    # and brokenhill1-7 are the OSM geometry chunks along them.
    'adelaide-kalgoorlie': (
        'freight-adelaide-kalgoorlie.json',
        ['sa-north1', 'sa-north2', 'sa-north3', 'sa-north4',
         'nullarbor1', 'nullarbor2', 'nullarbor3', 'nullarbor4',
         'nullarbor5', 'nullarbor6']),
    'broken-hill': (
        'freight-broken-hill.json',
        ['brokenhill1', 'brokenhill2', 'brokenhill3', 'brokenhill4',
         'brokenhill5', 'brokenhill6', 'brokenhill7']),
}
CORRIDOR = sys.argv[1] if len(sys.argv) > 1 else 'melbourne-adelaide'
DATA_FILE, REGIONS = CORRIDORS[CORRIDOR]


def hav_km(a, b):
    r = 6371.0
    dla = math.radians(b[0] - a[0])
    dlo = math.radians(b[1] - a[1])
    h = (math.sin(dla / 2) ** 2 + math.cos(math.radians(a[0]))
         * math.cos(math.radians(b[0])) * math.sin(dlo / 2) ** 2)
    return 2 * r * math.asin(math.sqrt(h))


def load_segments():
    segs = set()
    for name in REGIONS:
        with open(os.path.join(ROOT, 'public', 'rail', f'{name}.json')) as f:
            for a, b, c, d in json.load(f)['segments']:
                segs.add((a, b, c, d))
    return list(segs)


def build_graph(segs, extra_points):
    """Node graph over segment endpoints; extra_points are projected onto
    their nearest segment and spliced in. Returns (adjacency, snapped)."""
    # Project each timing point onto the nearest segment.
    snapped = {}
    splits = {}  # segment index -> list of (fraction, point)
    for name, (lat, lng) in extra_points.items():
        kx = 111320 * math.cos(math.radians(lat))
        best = (1e18, None, 0.0, lat, lng)
        for i, (a, b, c, d) in enumerate(segs):
            ax, ay = (b - lng) * kx, (a - lat) * 111320
            bx, by = (d - lng) * kx, (c - lat) * 111320
            dx, dy = bx - ax, by - ay
            len2 = dx * dx + dy * dy
            if not len2:
                continue
            f = max(0.0, min(1.0, -(ax * dx + ay * dy) / len2))
            dist = math.hypot(ax + dx * f, ay + dy * f)
            if dist < best[0]:
                best = (dist, i, f, a + (c - a) * f, b + (d - b) * f)
        dist, i, f, plat, plng = best
        snapped[name] = (round(plat, 5), round(plng, 5))
        splits.setdefault(i, []).append((f, snapped[name]))
        print(f'{name}: projected {dist:.0f} m onto track')
    # Merge endpoints within ~25 m: geometry fetched per region rounds
    # shared OSM nodes slightly differently, which otherwise disconnects
    # the graph at region seams (e.g. Melbourne/Seymour, 1 m apart).
    parent = {}

    def find(x):
        parent.setdefault(x, x)
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    nodes = set()
    for a, b, c, d in segs:
        nodes.add((a, b)); nodes.add((c, d))
    grid = {}
    for n in nodes:
        grid.setdefault((int(n[0] / 0.0003), int(n[1] / 0.0003)), []).append(n)
    for n in nodes:
        ci, cj = int(n[0] / 0.0003), int(n[1] / 0.0003)
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for m in grid.get((ci + di, cj + dj), []):
                    if m > n and hav_km(n, m) < 0.025:
                        parent[find(m)] = find(n)
    canon = {n: find(n) for n in nodes}
    snapped = {k: canon.get(v, v) for k, v in snapped.items()}
    splits = {i: [(f, canon.get(pt, pt)) for f, pt in v]
              for i, v in splits.items()}
    segs = [(canon[(a, b)][0], canon[(a, b)][1],
             canon[(c, d)][0], canon[(c, d)][1]) for a, b, c, d in segs]

    adj = {}

    def add(p, q):
        if p == q:
            return
        w = hav_km(p, q)
        adj.setdefault(p, []).append((q, w))
        adj.setdefault(q, []).append((p, w))

    for i, (a, b, c, d) in enumerate(segs):
        chain = [(0.0, (a, b)), (1.0, (c, d))] + splits.get(i, [])
        chain.sort()
        for (_, p), (_, q) in zip(chain, chain[1:]):
            add(p, q)
    return adj, snapped


def shortest(adj, start, goal):
    dist = {start: 0.0}
    prev = {}
    heap = [(0.0, start)]
    while heap:
        du, u = heapq.heappop(heap)
        if du > dist.get(u, 1e18):
            continue
        if u == goal:
            break
        for v, w in adj.get(u, []):
            nd = du + w
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                prev[v] = u
                heapq.heappush(heap, (nd, v))
    if goal not in dist:
        return None, None
    path = [goal]
    while path[-1] != start:
        path.append(prev[path[-1]])
    path.reverse()
    return path, dist[goal]


def simplify(pts, tol_m=20.0):
    if len(pts) <= 2:
        return pts
    lat0 = pts[0][0]
    proj = [(math.radians(p[1]) * 6371000 * math.cos(math.radians(lat0)),
             math.radians(p[0]) * 6371000) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        ax, ay = proj[i]
        bx, by = proj[j]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        dmax, idx = -1.0, -1
        for k in range(i + 1, j):
            px, py = proj[k]
            d = (abs(dy * px - dx * py + bx * ay - by * ax) / length
                 if length else math.hypot(px - ax, py - ay))
            if d > dmax:
                dmax, idx = d, k
        if dmax > tol_m:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [p for p, k in zip(pts, keep) if k]


def main():
    freight_path = os.path.join(ROOT, 'public', DATA_FILE)
    with open(freight_path) as f:
        data = json.load(f)
    points = data['points']  # insertion order = corridor order
    names = list(points)
    adj, snapped = build_graph(load_segments(), points)
    line = []
    point_km = {}
    total = 0.0
    for a_name, b_name in zip(names, names[1:]):
        path, km = shortest(adj, snapped[a_name], snapped[b_name])
        if path is None:
            raise SystemExit(f'No rail path {a_name} -> {b_name}')
        print(f'{a_name} -> {b_name}: {km:.1f} km, {len(path)} nodes')
        point_km[a_name] = round(total, 3)
        total += km
        line.extend(path if not line else path[1:])
    point_km[names[-1]] = round(total, 3)
    # Simplify for size but keep every timing point exactly, and recompute
    # arc lengths on the simplified line so pointKm matches what the app
    # interpolates along.
    snapped_set = set(snapped.values())
    chunks = []
    chunk = [line[0]]
    for p in line[1:]:
        chunk.append(p)
        if p in snapped_set:
            chunks.append(chunk)
            chunk = [p]
    if len(chunk) > 1:
        chunks.append(chunk)
    simple = []
    for chunk in chunks:
        s = simplify(chunk)
        simple.extend(s if not simple else s[1:])
    # Arc length of each timing point on the simplified line.
    cum = [0.0]
    for p, q in zip(simple, simple[1:]):
        cum.append(cum[-1] + hav_km(p, q))
    index_of = {}
    for i, p in enumerate(simple):
        index_of.setdefault(p, i)
    for name in names:
        point_km[name] = round(cum[index_of[snapped[name]]], 3)
    data['line'] = [[p[0], p[1]] for p in simple]
    data['pointKm'] = point_km
    data['lineKm'] = round(cum[-1], 1)
    with open(freight_path, 'w') as f:
        json.dump(data, f, separators=(',', ':'))
    print(f'Corridor line: {len(simple)} points, {cum[-1]:.1f} km, '
          f'{os.path.getsize(freight_path) // 1024} KB data file')


if __name__ == '__main__':
    main()
