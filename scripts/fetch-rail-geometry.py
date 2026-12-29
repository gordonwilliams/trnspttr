import json, urllib.request, urllib.parse, time, os, math, sys
REGIONS = {
 # name: (south, west, north, east)
 'wollongong': (-34.90, 150.55, -34.10, 151.05),
 'bluemountains': (-33.85, 150.05, -33.35, 150.65),
 'centralcoast': (-33.55, 151.15, -32.85, 151.65),
 'southernhighlands': (-35.35, 149.05, -34.25, 150.45),
 'hunter': (-32.75, 150.85, -31.95, 151.85),
 'sunshinecoast': (-27.15, 152.85, -26.15, 153.15),
 'ipswichwest': (-27.75, 152.35, -27.45, 152.75),
 'geelong': (-38.35, 144.20, -37.95, 144.65),
 'gippsland': (-38.35, 145.45, -37.75, 147.75),
 'ballarat': (-37.85, 142.85, -37.15, 144.45),
 'bendigo': (-37.05, 143.45, -35.25, 144.85),
 'seymour': (-37.45, 144.95, -35.95, 147.00),
 'warnambool': (-38.45, 142.35, -38.05, 144.35),
 'bunbury': (-33.45, 115.55, -32.45, 115.95),
 # Narromine yard (2026-12-29): the simplified long-distance geometry
 # (hunterwest2/3) disconnects at Narromine, where the Parkes line
 # diverges; unsimplified geometry including yard tracks bridges it
 # for the Hunter Valley freight corridor line.
 'narromine1': (-32.32, 148.14, -32.18, 148.32),
}
# Long-distance corridors added 2026-12-28 (North Coast NSW + Queensland
# north of Gympie). Fetched with simplification (12 m Douglas-Peucker),
# siding/yard/spur ways excluded, station points projected onto the track,
# and station points >600 m from live track dropped (closed branches).
# Run: python3 scripts/fetch-rail-geometry.py northcoast1 qldnorth1 ...
LONG_DISTANCE = {
 'northcoast1': (-32.85, 151.30, -31.30, 152.95),
 'northcoast2': (-31.45, 152.55, -29.95, 153.25),
 'northcoast3': (-30.10, 152.75, -28.55, 153.15),
 'northcoast4': (-28.65, 152.85, -27.45, 153.15),
 'qldnorth1': (-26.35, 152.15, -24.35, 153.00),
 'qldnorth2': (-24.95, 150.25, -22.75, 152.55),
 'qldnorth3': (-23.55, 148.35, -20.95, 150.75),
 'qldnorth4': (-20.65, 146.55, -18.75, 148.75),
 'qldnorth5': (-19.45, 145.65, -16.75, 146.95),
 # Melbourne–Adelaide freight corridor (2026-12-28): Ararat–Dimboola–
 # Serviceton and Wolseley–Murray Bridge–Adelaide Hills.
 'westvic': (-37.55, 141.05, -36.15, 143.05),
 # Gheringhap–Maroona gap + south-east SA (2026-12-28): the original
 # westvic/savic boxes missed Gheringhap→Maroona and Wolseley→Tailem Bend,
 # so freight pins there had no geometry to snap to. savic box widened
 # south to cover Keith/Bordertown.
 'gheringhap': (-38.20, 142.70, -37.30, 144.35),
 'savic': (-36.55, 138.55, -34.85, 141.05),
 # Sydney–Melbourne freight corridor (2026-12-28): Albury–Wagga–Junee and
 # Junee–Cootamundra–Harden–Yass–Goulburn. seymour covers Tottenham–Albury,
 # southernhighlands Goulburn–Macarthur, sydney the freight terminals.
 'riverina1': (-36.25, 146.80, -34.75, 147.95),
 'riverina2': (-35.15, 147.45, -34.35, 149.85),
 # Mittagong-Picton-Macarthur-Glenfield: southernhighlands east edge and
 # sydney south edge left this stretch with no geometry.
 'macarthur': (-34.55, 150.30, -33.85, 151.00),
 # North-western Victoria (2026-12-29): Ballarat-Maryborough-Donald-
 # Ouyen-Mildura-Merbein for the 2016 PN 9101 Mildura freight paths.
 'northwest1': (-37.75, 142.75, -36.55, 143.95),
 'northwest2': (-36.85, 142.15, -35.55, 143.55),
 'northwest3': (-35.65, 141.75, -34.05, 142.75),
 # Maroona–Portland freight corridor (2026-12-29): westvic/gheringhap
 # only reach Willaura and warnambool starts east of Hamilton, so the
 # Hamilton–Portland stretch had no geometry. Two overlapping chunks:
 # Maroona–Hamilton and Hamilton–Portland.
 'portland1': (-38.05, 141.75, -37.30, 142.95),
 'portland2': (-38.45, 141.40, -37.80, 142.10),
 # Adelaide–Kalgoorlie (Parkeston) freight corridor (2026-12-29):
 # Dry Creek–Crystal Brook–Port Augusta/Spencer Junction, then the
 # Trans-Australian via Tarcoola and Cook to Parkeston. Sparse
 # country, so boxes are long and thin with overlaps at the seams.
 'sa-north1': (-35.00, 138.00, -33.55, 138.80),
 'sa-north2': (-33.55, 137.45, -32.25, 138.45),
 'sa-north3': (-32.65, 136.30, -30.95, 137.85),
 'sa-north4': (-31.35, 134.15, -30.55, 136.55),
 'nullarbor1': (-31.10, 132.30, -30.35, 134.85),
 'nullarbor2': (-31.10, 130.15, -30.35, 132.60),
 'nullarbor3': (-31.25, 127.85, -30.40, 130.65),
 'nullarbor4': (-31.35, 126.05, -30.55, 128.35),
 'nullarbor5': (-31.25, 123.40, -30.50, 126.55),
 'nullarbor6': (-31.05, 121.15, -30.45, 123.65),
 # Sydney–Adelaide via Broken Hill freight corridor (2026-12-29),
 # modelled Cootamundra West–Parkes–Condobolin–Ivanhoe–Menindee–
 # Broken Hill–Peterborough–Crystal Brook.
 'brokenhill1': (-34.85, 147.60, -32.95, 148.40),
 'brokenhill2': (-33.50, 146.15, -32.80, 148.40),
 'brokenhill3': (-33.30, 144.00, -32.55, 146.45),
 'brokenhill4': (-33.00, 142.15, -32.30, 144.25),
 'brokenhill5': (-32.60, 140.30, -31.65, 142.65),
 'brokenhill6': (-33.25, 138.55, -31.95, 141.10),
 'brokenhill7': (-33.60, 137.95, -32.75, 138.95),
 # Hunter Valley / Moree freight corridors (2026-12-29): hunter only
 # reaches Muswellbrook, so Muswellbrook-Gulgong, Gulgong-Dubbo-
 # Narromine, Narromine-Parkes (Goobang Jct) and the Muswellbrook-
 # Werris Creek-Narrabri-Moree line had no geometry.
 'hunterwest1': (-32.65, 149.40, -32.05, 151.05),
 'hunterwest2': (-32.55, 148.05, -31.60, 149.75),
 'hunterwest3': (-33.35, 147.95, -32.05, 148.55),
 'moree1': (-32.40, 150.45, -31.20, 151.05),
 'moree2': (-31.50, 149.60, -30.15, 150.85),
 'moree3': (-30.50, 149.55, -29.30, 150.05),
}
OUT='/home/hatch/workspace/trnspttr-public/public/rail'
def _proj(lat,lng,lat0):
    return (math.radians(lng)*6371000*math.cos(math.radians(lat0)), math.radians(lat)*6371000)
def _dp(pts,tol=12.0):
    if len(pts)<=2: return pts
    P=[_proj(a,b,pts[0][0]) for a,b in pts]
    keep=[False]*len(pts); keep[0]=keep[-1]=True; stack=[(0,len(pts)-1)]
    while stack:
        i,j=stack.pop(); ax,ay=P[i]; bx,by=P[j]; dx,dy=bx-ax,by-ay; L=math.hypot(dx,dy)
        dmax=-1; idx=-1
        for k in range(i+1,j):
            px,py=P[k]
            d=abs(dy*px-dx*py+bx*ay-by*ax)/L if L else math.hypot(px-ax,py-ay)
            if d>dmax: dmax,idx=d,k
        if dmax>tol: keep[idx]=True; stack.append((i,idx)); stack.append((idx,j))
    return [p for p,k in zip(pts,keep) if k]
def _nearest(lat,lng,segs):
    px,py=_proj(lat,lng,lat); best=(1e18,lat,lng)
    for a,b,c,d in segs:
        ax,ay=_proj(a,b,lat); bx,by=_proj(c,d,lat); dx,dy=bx-ax,by-ay; L2=dx*dx+dy*dy
        tt=0 if L2==0 else max(0,min(1,((px-ax)*dx+(py-ay)*dy)/L2))
        dist=math.hypot(px-(ax+tt*dx),py-(ay+tt*dy))
        if dist<best[0]: best=(dist,a+tt*(c-a),b+tt*(d-b))
    return best

ALL = {**REGIONS, **LONG_DISTANCE}
for name in (sys.argv[1:] or list(REGIONS)):
    s,w,n,e = ALL[name]
    long_distance = name in LONG_DISTANCE
    if long_distance:
        q=(f'[out:json][timeout:120];'
           f'(way["railway"~"^(rail|light_rail)$"]["service"!~"^(siding|yard|spur)$"]({s},{w},{n},{e});'
           f'node["railway"~"^(station|halt)$"]({s},{w},{n},{e});'
           f'node["public_transport"="stop_position"]["train"="yes"]({s},{w},{n},{e}););out geom;')
    else:
        q=(f'[out:json][timeout:90];'
           f'(way["railway"~"^(rail|light_rail|narrow_gauge)$"]({s},{w},{n},{e});'
           f'node["railway"~"^(station|halt)$"]({s},{w},{n},{e});'
           f'node["public_transport"="stop_position"]({s},{w},{n},{e}););out geom;')
    data=None
    for host in ['overpass-api.de','overpass.kumi.systems']:
        try:
            req=urllib.request.Request(f'https://{host}/api/interpreter?data='+urllib.parse.quote(q),
                headers={'user-agent':'TRNSPTTR/1.0 (trnspttr.pages.dev)'})
            with urllib.request.urlopen(req, timeout=120) as r:
                data=json.load(r); break
        except Exception as ex:
            print(name,host,'failed',ex); time.sleep(3)
    if not data: print(name,'FAILED'); continue
    segs=[]; stations=[]
    if long_distance:
        segset=set(); raw=[]
        for el in data.get('elements',[]):
            if el['type']=='node' and 'lat' in el:
                raw.append((el['lat'],el['lon']))
            pts=[(p['lat'],p['lon']) for p in (el.get('geometry') or [])]
            if len(pts)<2: continue
            pts=[(round(a,5),round(b,5)) for a,b in _dp(pts)]
            for a,b in zip(pts,pts[1:]):
                if a==b: continue
                seg=(a[0],a[1],b[0],b[1]); rev=(b[0],b[1],a[0],a[1])
                if rev not in segset: segset.add(seg)
        segs=[list(x) for x in sorted(segset)]
        projected=[]
        for lat,lng in raw:
            dist,qlat,qlng=_nearest(lat,lng,segs)
            if dist<=600: projected.append((round(qlat,5),round(qlng,5)))
        stations=[]
        for pt in sorted(set(projected)):
            if all(abs(pt[0]-u[0])>0.00013 or abs(pt[1]-u[1])>0.00013 for u in stations):
                stations.append(pt)
    else:
        for el in data.get('elements',[]):
            if el['type']=='node' and 'lat' in el:
                stations.append([round(el['lat'],5),round(el['lon'],5)])
            g=el.get('geometry') or []
            pts=[(round(p['lat'],5),round(p['lon'],5)) for p in g]
            for a,b in zip(pts,pts[1:]):
                if a!=b: segs.append([a[0],a[1],b[0],b[1]])
        stations=sorted({tuple(x) for x in stations})
    with open(f'{OUT}/{name}.json','w') as f: json.dump({'segments':segs},f,separators=(',',':'))
    with open(f'{OUT}/{name}-stations.json','w') as f: json.dump({'stations':[list(x) for x in stations]},f,separators=(',',':'))
    print(name,len(segs),'segs',len(stations),'stations',
          os.path.getsize(f'{OUT}/{name}.json')//1024,'KB')
    time.sleep(2)
