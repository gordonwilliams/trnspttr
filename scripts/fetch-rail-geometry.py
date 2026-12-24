import json, urllib.request, urllib.parse, time, os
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
}
OUT='/home/hatch/workspace/trnspttr-public/public/rail'
for name,(s,w,n,e) in REGIONS.items():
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
