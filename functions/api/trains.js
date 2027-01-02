// Cloudflare Pages Function: GET /api/trains?lat=-37.87&lng=145.16
// Fetches Transport Victoria GTFS-Realtime vehicle positions (Metro + V/Line),
// decodes the protobuf, and returns the 20 trains closest to the user,
// or up to 100 trains on member-selected lines (?lines=Mode|Line,...),
// plus a per-line summary for the filter tree.
// Requires the PTV_KEYID environment variable (free key from
// https://opendata-signup.transport.vic.gov.au/). The key stays server-side.

const VIC_FEEDS = [
  { mode: 'Metro', url: 'https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/metro/vehicle-positions' },
  { mode: 'V/Line', url: 'https://api.opendata.transport.vic.gov.au/opendata/public-transport/gtfs/realtime/v1/vline/vehicle-positions' },
];
// NSW: Sydney Trains, NSW TrainLink (intercity/regional) and Sydney Metro.
// Requires TFNSW_API_KEY (free, opendata.transport.nsw.gov.au) with the
// Public Transport - Realtime Vehicle Positions products enabled.
// QLD (Translink) and SA (Adelaide Metro) feeds are keyless.
const QLD_FEEDS = [
  { mode: 'Queensland Rail', url: 'https://gtfsrt.api.translink.com.au/api/realtime/SEQ/VehiclePositions/Rail' },
];
const SA_TRAIN_ROUTES = new Set(['SEAFRD','GAW','GAWC','BEL','OUTHA','GRNG','FLNDRS','PTDOCK','INDSTB','GLNELG','BTANIC']);
const SA_FEEDS = [
  { mode: 'Adelaide Metro', url: 'https://gtfs.adelaidemetro.com.au/v1/realtime/vehicle_positions',
    headers: { accept: 'application/x-google-protobuf' },
    filter: (t) => SA_TRAIN_ROUTES.has(String(t.route || '').toUpperCase()) },
];
// NZ: Auckland Transport + Metlink (Wellington) GTFS-Realtime vehicle
// positions. Free keys: dev-portal.at.govt.nz (AT_API_KEY, header
// Ocp-Apim-Subscription-Key) and opendata.metlink.org.nz
// (METLINK_API_KEY, header x-api-key). Env-gated like NSW/ACT.
const NZ_FEEDS = [
  { mode: 'Auckland Transport', env: 'AT_API_KEY',
    url: 'https://api.at.govt.nz/realtime/legacy/vehiclelocations',
    headers: (k) => ({ 'Ocp-Apim-Subscription-Key': k, accept: 'application/x-protobuf' }),
    // Train routes only (CRL-era pattern names + Te Huia); buses/ferries excluded.
    filter: (t) => /^(E-W|O-W|S-C|HUIA)-/.test(String(t.route || '')) },
  { mode: 'Metlink', env: 'METLINK_API_KEY',
    url: 'https://api.opendata.metlink.org.nz/v1/gtfs-rt/vehiclepositions',
    headers: (k) => ({ 'x-api-key': k, accept: 'application/x-protobuf' }),
    // Route ids 2-6 are the five Wellington train lines.
    filter: (t) => ['2', '3', '4', '5', '6'].includes(String(t.route || '')) },
];
const NZ_LINES = {
  'E-W': 'Eastern–Western', 'O-W': 'Onehunga–Western', 'S-C': 'Southern–City',
  HUIA: 'Te Huia',
  2: 'Kāpiti Line', 3: 'Melling Line', 4: 'Wairarapa Line',
  5: 'Hutt Valley Line', 6: 'Johnsonville Line',
};
const NSW_FEEDS = [
  { mode: 'Sydney Trains', url: 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/sydneytrains' },
  { mode: 'NSW TrainLink', url: 'https://api.transport.nsw.gov.au/v1/gtfs/vehiclepos/nswtrains',
    // 4T.C.* route ids are coaches, not trains.
    filter: (t) => !/^4T\.C\./i.test(String(t.route || '')) },
  { mode: 'Sydney Metro', url: 'https://api.transport.nsw.gov.au/v2/gtfs/vehiclepos/metro' },
];

// ---- minimal protobuf reader (varint / length-delimited / 32-bit float) ----
function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  let i = pos;
  for (;;) {
    const byte = buf[i++];
    result |= BigInt(byte & 0x7f) << shift;
    if (!(byte & 0x80)) break;
    shift += 7n;
  }
  return [result, i];
}

function* fields(buf) {
  let pos = 0;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  while (pos < buf.length) {
    let tag;
    [tag, pos] = readVarint(buf, pos);
    const num = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (wire === 0) {
      let v;
      [v, pos] = readVarint(buf, pos);
      yield [num, Number(v)];
    } else if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      const n = Number(len);
      yield [num, buf.subarray(pos, pos + n)];
      pos += n;
    } else if (wire === 5) {
      yield [num, view.getFloat32(pos, true)];
      pos += 4;
    } else if (wire === 1) {
      yield [num, view.getFloat64(pos, true)];
      pos += 8;
    } else {
      return; // unknown wire type: stop rather than misparse
    }
  }
}

const text = (bytes) => new TextDecoder().decode(bytes);

function parseVehicle(bytes) {
  const v = {};
  for (const [num, val] of fields(bytes)) {
    if (num === 1 && val instanceof Uint8Array) {
      // TripDescriptor: route_id = 5
      for (const [n2, v2] of fields(val)) {
        if (n2 === 5 && v2 instanceof Uint8Array) v.route = text(v2);
        if (n2 === 1 && v2 instanceof Uint8Array) v.tripId = text(v2);
        if (n2 === 2 && v2 instanceof Uint8Array) v.startTime = text(v2);
        if (n2 === 3 && v2 instanceof Uint8Array) v.startDate = text(v2);
        if (n2 === 6) v.directionId = v2;
      }
    } else if (num === 2 && val instanceof Uint8Array) {
      // Position: latitude 1, longitude 2, bearing 3, speed 5 (m/s)
      for (const [n2, v2] of fields(val)) {
        if (n2 === 1) v.lat = v2;
        if (n2 === 2) v.lng = v2;
        if (n2 === 3) v.bearing = v2;
        if (n2 === 5) v.speed = v2;
      }
    } else if (num === 5) {
      v.timestamp = val;
    } else if (num === 8 && val instanceof Uint8Array) {
      // VehicleDescriptor: id 1, label 2
      for (const [n2, v2] of fields(val)) {
        if (n2 === 1 && v2 instanceof Uint8Array) v.vehicleId = text(v2);
        if (n2 === 2 && v2 instanceof Uint8Array) v.label = text(v2);
      }
    }
  }
  return v;
}

// Feeds occasionally report a vehicle at 0,0 (Gulf of Guinea) when its
// GPS has no fix — drop those and any out-of-range coordinates.
function validPos(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 &&
    !(Math.abs(lat) < 0.5 && Math.abs(lng) < 0.5);
}

function parseFeed(buf) {
  const trains = [];
  for (const [num, val] of fields(buf)) {
    if (num !== 2 || !(val instanceof Uint8Array)) continue; // FeedEntity
    for (const [n2, v2] of fields(val)) {
      if (n2 === 4 && v2 instanceof Uint8Array) {
        const v = parseVehicle(v2);
        if (validPos(v.lat, v.lng)) trains.push(v);
      }
    }
  }
  return trains;
}

const LINE_NAMES = {
  ALM: 'Alamein', BEG: 'Belgrave', CBE: 'Cranbourne', CCL: 'City Circle',
  CGB: 'Craigieburn', FKN: 'Frankston', GWY: 'Glen Waverley', HBE: 'Hurstbridge',
  LIL: 'Lilydale', MDD: 'Mernda', PKM: 'Pakenham', RCE: 'Flemington Racecourse',
  SHM: 'Sandringham', STY: 'Stony Point', SUY: 'Sunbury', UFD: 'Upfield',
  WER: 'Werribee', WIL: 'Williamstown',
  ABY: 'Seymour', ART: 'Ballarat', BAT: 'Ballarat', BDE: 'Traralgon',
  BGO: 'Bendigo', ECH: 'Bendigo', GEL: 'Geelong', MBY: 'Ballarat',
  SER: 'Seymour', SNH: 'Seymour', SWL: 'Bendigo', TRN: 'Traralgon',
  WBL: 'Geelong',
};
const NSW_LINES = {
  T1: 'T1 North Shore & Western', T2: 'T2 Inner West & Leppington',
  T3: 'T3 Bankstown', T4: 'T4 Eastern Suburbs & Illawarra',
  T5: 'T5 Cumberland', T6: 'T6 Lidcombe & Bankstown', T7: 'T7 Olympic Park',
  T8: 'T8 Airport & South', T9: 'T9 Northern',
  BMT: 'Blue Mountains Line', CCN: 'Central Coast & Newcastle Line',
  SCO: 'South Coast Line', SHL: 'Southern Highlands Line', HUN: 'Hunter Line',
  SMNW: 'Metro North West & Bankstown', ESI: 'T4 Eastern Suburbs & Illawarra',
  APS: 'T8 Airport & South', IWL: 'T2 Inner West & Leppington',
  WST: 'T1 North Shore & Western', NTH: 'T1 North Shore & Western',
  NTN: 'T9 Northern', NSN: 'T9 Northern', OPK: 'T7 Olympic Park',
  OLY: 'T7 Olympic Park', CMB: 'T5 Cumberland',
  LEP: 'T2 Inner West & Leppington', EPP: 'Epping', HBY: 'Hornsby', RIC: 'Richmond',
  BWD: 'T3 Bankstown', LID: 'T6 Lidcombe & Bankstown',
  MAC: 'T8 Airport & South', CAM: 'T8 Airport & South',
  WOL: 'Wollongong', NEW: 'Newcastle', GOS: 'Gosford', KAT: 'Katoomba',
  LIT: 'Lithgow', PEN: 'Penrith', EMB: 'Emu Plains',
};
// Queensland route ids are two-letter codes for each end of the run,
// e.g. BDVL = Airport (Brisbane Domestic) to Varsity Lakes. Decode to a
// direction-independent line name so both directions group together.
const QLD_ENDS = {
  BD: 'Airport', AP: 'Airport', BR: 'Brisbane City', BN: 'Beenleigh',
  FG: 'Ferny Grove', VL: 'Varsity Lakes', GL: 'Gold Coast', CL: 'Cleveland',
  SH: 'Shorncliffe', DB: 'Doomben', CA: 'Caboolture', IP: 'Ipswich',
  RW: 'Rosewood', NA: 'Nambour', GY: 'Gympie North', SP: 'Springfield',
  RP: 'Redcliffe Peninsula', MB: 'Redcliffe Peninsula',
};
function qldLineName(code) {
  if (!/^[A-Z]{4}$/.test(code)) return null;
  const ends = [QLD_ENDS[code.slice(0, 2)], QLD_ENDS[code.slice(2)]]
    .filter((name) => name && name !== 'Brisbane City');
  const unique = [...new Set(ends)].sort();
  return unique.length ? unique.join(' / ') : 'Brisbane City';
}
const SA_LINES = {
  SEAFRD: 'Seaford', GAW: 'Gawler', GAWC: 'Gawler Central', BEL: 'Belair',
  OUTHA: 'Outer Harbor', GRNG: 'Grange', FLNDRS: 'Flinders', PTDOCK: 'Port Dock',
  INDSTB: 'Outer Harbor', GLNELG: 'Glenelg tram', BTANIC: 'Botanic tram',
};
function lineName(route, mode) {
  if (mode && !['Metro','V/Line','Sydney Trains','NSW TrainLink','Sydney Metro','Queensland Rail','Adelaide Metro','Canberra Light Rail','Auckland Transport','Metlink'].includes(mode)) return route || mode;
  if (mode === 'Canberra Light Rail') return 'Gungahlin – Civic';
  if (mode === 'Auckland Transport' || mode === 'Metlink') {
    return NZ_LINES[String(route || '').replace(/-\d+$/, '')] || 'Other';
  }
  if (!route) return null;
  const raw = String(route);
  if (mode === 'Queensland Rail') {
    return qldLineName(raw.toUpperCase().replace(/-\d+$/, '')) || 'Other';
  }
  if (mode === 'Adelaide Metro') {
    const code = raw.toUpperCase().split(/[^A-Z]/)[0];
    return SA_LINES[code] || 'Other';
  }
  if (mode === 'NSW TrainLink') {
    // Route ids look like 4T.T.BMT (train) or 4T.C.141 (coach, filtered out).
    const code = raw.toUpperCase().split('.').pop();
    return NSW_LINES[code] || 'Regional XPT / Xplorer';
  }
  const m = raw.match(/-([A-Z]{3})(?:-R)?:?$/);
  if (m && LINE_NAMES[m[1]]) return LINE_NAMES[m[1]];
  if (/^CTY_NC/i.test(raw)) return 'North Coast (regional)';
  const prefix = raw.split('_')[0].toUpperCase();
  if (NSW_LINES[prefix]) return NSW_LINES[prefix];
  // Unrecognised feed codes (e.g. empty-stock workings) group as Other.
  if (mode === 'Sydney Trains' || mode === 'Sydney Metro') return 'Other';
  return raw;
}


// UK: estimated positions from railinfo.uk (Network Rail / National Rail
// Darwin) + London Underground from TfL arrival predictions via railinfo.
// Free, no key; fair use 240 req/min/IP, feed regenerates ~40s, so cache
// server-side 45s — one upstream poll regardless of member count.
let ukCache = { at: 0, trains: [] };
async function fetchUkTrains() {
  if (Date.now() - ukCache.at < 45000 && ukCache.trains.length) return ukCache.trains;
  const headers = { 'user-agent': 'TRNSPTTR/1.0 (trnspttr.pages.dev)', accept: 'application/json' };
  const out = [];
  try {
    const [mainRes, tubeRes] = await Promise.all([
      fetch('https://api.railinfo.uk/map/trains', { headers, signal: AbortSignal.timeout(10000) }),
      fetch('https://api.railinfo.uk/map/tube', { headers, signal: AbortSignal.timeout(10000) }),
    ]);
    if (mainRes.ok) {
      const data = await mainRes.json();
      for (const t of data.trains || []) {
        if (!validPos(t.lat, t.lon)) continue;
        if (!t.next) continue; // not started / stale ghost
        if (t.operator === 'London Underground') continue; // Tube feed covers LU properly
        const operator = t.operator || 'UK train';
        out.push({
          uk: true, mode: operator, route: operator,
          label: `${t.origin} → ${t.destination}`,
          destination: t.destination, lat: t.lat, lng: t.lon,
          delayMin: typeof t.delay_min === 'number' ? Math.max(-15, Math.min(120, t.delay_min)) : null,
          nextStation: t.next?.name || null, nextCrs: t.next?.crs || null,
          nextEst: t.next?.est || null, lastStation: t.last?.name || null, lastCrs: t.last?.crs || null,
          estimated: true,
        });
      }
    }
    if (tubeRes.ok) {
      const data = await tubeRes.json();
      for (const t of data.trains || []) {
        if (!validPos(t.lat, t.lon)) continue;
        out.push({
          uk: true, mode: 'London Underground', route: t.line_name || 'Underground',
          label: `to ${t.destination}`, destination: t.destination,
          lat: t.lat, lng: t.lon, delayMin: null,
          nextStation: t.next || null, nextCrs: null,
          nextEst: typeof t.due_min === 'number' ? `in ~${t.due_min} min` : null,
          lastStation: t.location || null, estimated: true,
        });
      }
    }
  } catch { /* UK layer absent on failure; AU/NZ unaffected */ }
  if (out.length) ukCache = { at: Date.now(), trains: out };
  return ukCache.trains;
}

const MODE_STATE = {
  Metro: 'Victoria', 'V/Line': 'Victoria',
  'Sydney Trains': 'New South Wales', 'NSW TrainLink': 'New South Wales',
  'Sydney Metro': 'New South Wales',
  'Queensland Rail': 'Queensland',
  'Adelaide Metro': 'South Australia',
  'Canberra Light Rail': 'ACT',
  'Auckland Transport': 'New Zealand', Metlink: 'New Zealand',
};
function lineKey(t) {
  return `${t.mode}|${lineName(t.route, t.mode) || 'Other'}`;
}

function distanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return json({ error: 'lat and lng query parameters are required.' }, 400);
  }
  const key = context.env.PTV_KEYID;
  if (!key) {
    return json(
      { error: 'Live trains are not configured yet. The site admin needs to add a free Transport Victoria open data key.' },
      503,
    );
  }

  // board=1: railcam "Next train" board. Only the VIC feeds are needed
  // and map snapping is skipped below, so this answers fast enough for
  // 5-second polling instead of fetching every national feed (~4s).
  const board = url.searchParams.get('board') === '1';
  const ukCrs = url.searchParams.get('ukcrs');
  if (ukCrs) {
    const uk = await fetchUkTrains();
    const boardTrains = uk
      .filter((t) => t.nextCrs === ukCrs || t.lastCrs === ukCrs)
      .sort((a, b) => String(a.nextEst).localeCompare(String(b.nextEst)))
      .slice(0, 3)
      .map((t) => ({ operator: t.mode, label: t.label, destination: t.destination,
        delayMin: t.delayMin, nextStation: t.nextStation, nextEst: t.nextEst, passing: t.lastCrs === ukCrs && t.nextCrs !== ukCrs }));
    return json({ board: boardTrains, updatedAt: new Date().toISOString() });
  }
  const all = [];
  const errors = [];
  const feeds = VIC_FEEDS.map((f) => ({ ...f, headers: { KeyID: key } }));
  if (!board) for (const f of [...QLD_FEEDS, ...SA_FEEDS]) feeds.push({ ...f, headers: f.headers || {} });
  if (!board && context.env.ACT_CLIENT_ID && context.env.ACT_CLIENT_SECRET) {
    feeds.push({
      mode: 'Canberra Light Rail',
      url: 'https://transport.api.act.gov.au/gtfs/data/gtfs/v2/vehicle-positions-mywayplus.pb',
      headers: { authorization: `Basic ${btoa(`${context.env.ACT_CLIENT_ID}:${context.env.ACT_CLIENT_SECRET}`)}` },
      // Light rail vehicles report route ids containing LR / RAIL; buses are numeric/R-routes.
      filter: (t) => /lr|rail|light/i.test(String(t.route || '')) || /lr|rail/i.test(String(t.label || '')),
    });
  }
  if (!board) {
    for (const f of NZ_FEEDS) {
      const k = context.env[f.env];
      if (k) feeds.push({ mode: f.mode, url: f.url, headers: f.headers(k), filter: f.filter });
    }
  }
  if (!board && context.env.TFNSW_API_KEY) {
    for (const f of NSW_FEEDS) {
      feeds.push({ ...f, headers: { Authorization: `apikey ${context.env.TFNSW_API_KEY}` } });
    }
  }
  // UK in parallel with AU/NZ feeds — awaiting it first added seconds
  // and could push the whole response into a Cloudflare HTML error page.
  const ukPromise = board ? Promise.resolve([]) : fetchUkTrains().catch(() => []);
  await Promise.all(
    feeds.map(async (feed) => {
      try {
        const res = await fetch(feed.url, { headers: feed.headers, signal: AbortSignal.timeout(6000) });
        if (!res.ok) {
          errors.push(`${feed.mode}: HTTP ${res.status}`);
          return;
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        for (const t of parseFeed(buf)) { if (!feed.filter || feed.filter(t)) all.push({ ...t, mode: feed.mode }); }
      } catch (e) {
        errors.push(`${feed.mode}: ${e.message}`);
      }
    }),
  );
  for (const t of await ukPromise) all.push(t);

  // Destination lookup from the static GTFS timetable (trip_headsign),
  // bundled as a static asset and refreshed weekly.
  let headsigns = null;
  try {
    const assetUrl = new URL('/trip-headsigns.json', url.origin);
    const assetRes = await fetch(assetUrl, { cf: { cacheTtl: 3600, cacheEverything: true } });
    if (assetRes.ok) headsigns = await assetRes.json();
  } catch { /* destinations are optional */ }
  const destination = (tripId) => {
    if (!headsigns || !tripId) return null;
    const i = headsigns.trips[tripId];
    return typeof i === 'number' ? headsigns.headsigns[i] : null;
  };

  // Per-line counts for the state > service > line filter tree.
  const summaryMap = new Map();
  for (const t of all) {
    const line = lineName(t.route, t.mode) || 'Other';
    const key = `${t.mode}|${line}`;
    const entry = summaryMap.get(key) ||
      { state: t.uk ? 'United Kingdom' : (MODE_STATE[t.mode] || 'Other'), mode: t.mode, line, count: 0 };
    entry.count += 1;
    summaryMap.set(key, entry);
  }
  const summary = [...summaryMap.values()];

  // ?lines=Mode|Line,Mode|Line restricts to member-ticked lines
  // (present-but-empty means no live lines ticked).
  const linesParam = url.searchParams.get('lines');
  const selectedLines = linesParam === null
    ? null
    : new Set(linesParam.split(',').filter(Boolean));

  const matched = all
    .map((t) => ({ ...t, distanceKm: distanceKm(lat, lng, t.lat, t.lng) }))
    .filter((t) => !selectedLines || selectedLines.has(lineKey(t)))
    .sort((a, b) => a.distanceKm - b.distanceKm);
  const matchedTotal = matched.length;
  const trains = matched
    .slice(0, selectedLines ? 100 : 20)
    .map((t) => {
      // NSW labels look like "14:56 Central Station to Leppington Station".
      let label = t.label || t.vehicleId || 'Train';
      let dest = destination(t.tripId);
      const m = label.match(/^\d{1,2}:\d{2}\s+(.+?)\s+to\s+(.+?)\s*$/);
      if (m) {
        dest = dest || m[2].replace(/ Station$/, '');
        label = `${m[1].replace(/ Station$/, '')} to ${dest}`;
      } else if (t.mode === 'Sydney Metro' && typeof t.bearing === 'number') {
        // Metro runs NW (Tallawong) / SE (Sydenham).
        const b = ((t.bearing % 360) + 360) % 360;
        dest = dest || (b > 180 ? 'Tallawong' : 'Sydenham');
      }
      return {
      mode: t.mode,
      label,
      route: lineName(t.route, t.mode),
      destination: dest,
      lat: t.lat,
      lng: t.lng,
      bearing: typeof t.bearing === 'number' ? ((Math.round(t.bearing) % 360) + 360) % 360 : null,
      speedKmh: typeof t.speed === 'number' ? Math.round(t.speed * 3.6) : null,
      distanceKm: Math.round(t.distanceKm * 100) / 100,
      timestamp: t.timestamp || null,
      estimated: t.estimated || undefined,
      delayMin: t.delayMin ?? undefined,
      nextStation: t.nextStation || undefined,
      nextEst: t.nextEst || undefined,
      detail: t.uk
        ? [t.nextStation ? `Next: ${t.nextStation}${t.nextEst ? ` ~${t.nextEst}` : ''}` : null,
           t.delayMin > 0 ? `${t.delayMin} min late` : t.delayMin < 0 ? `${-t.delayMin} min early` : 'On time',
           'Estimated position (signalling/Darwin)'].filter(Boolean).join(' · ')
        : undefined,
      };
    });

  // Snap pins onto OpenStreetMap railway lines server-side (cached), so
  // they sit on the track. Client-side snapping proved unreliable.
  // Skipped for the railcam board, which only needs distances.
  if (!board) {
    try {
      const d = 0.09;
      const rlat = Math.round(lat * 10) / 10;
      const rlng = Math.round(lng * 10) / 10;
      const q = `[out:json][timeout:20];(way["railway"~"^(rail|light_rail|tram|subway|narrow_gauge|monorail)$"](${rlat - d},${rlng - d},${rlat + d},${rlng + d});node["railway"~"^(station|halt|tram_stop)$"](${rlat - d},${rlng - d},${rlat + d},${rlng + d});node["public_transport"~"^(station|stop_position)$"](${rlat - d},${rlng - d},${rlat + d},${rlng + d}););out geom;`;
      let res = null;
      for (const host of ['overpass-api.de', 'overpass.kumi.systems']) {
        try {
          res = await fetch(`https://${host}/api/interpreter?data=${encodeURIComponent(q)}`, {
            headers: { 'user-agent': 'TRNSPTTR/1.0 (trnspttr.pages.dev)' },
            cf: { cacheTtl: 86400, cacheEverything: true },
            signal: AbortSignal.timeout(4000),
          });
          if (res.ok) break;
        } catch { res = null; }
      }
      if (res && res.ok) {
        const data = await res.json();
        const segs = [];
        const stations = [];
        for (const el of data.elements || []) {
          if (el.type === 'node' && typeof el.lat === 'number') stations.push([el.lat, el.lon]);
          const g = el.geometry || [];
          for (let i = 0; i + 1 < g.length; i++) segs.push([g[i].lat, g[i].lon, g[i + 1].lat, g[i + 1].lon]);
        }
        for (const t of trains) {
          let best = null;
          const kx = 111320 * Math.cos((t.lat * Math.PI) / 180);
          for (const [lat1, lng1, lat2, lng2] of segs) {
            if (Math.abs(lat1 - t.lat) > 0.03 || Math.abs(lng1 - t.lng) > 0.03) continue;
            const ax = (lng1 - t.lng) * kx, ay = (lat1 - t.lat) * 111320;
            const bx = (lng2 - t.lng) * kx, by = (lat2 - t.lat) * 111320;
            const dx = bx - ax, dy = by - ay;
            const len2 = dx * dx + dy * dy;
            if (!len2) continue;
            const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
            const px = ax + dx * f, py = ay + dy * f;
            const dist = Math.hypot(px, py);
            if (dist > 1500) continue;
            let bearing = (Math.atan2(dx, dy) * 180) / Math.PI;
            if (t.bearing != null) {
              const diff = ((bearing - t.bearing + 540) % 360) - 180;
              if (Math.abs(diff) > 90) bearing += 180;
            }
            if (!best || dist < best.dist) {
              best = { lat: t.lat + py / 111320, lng: t.lng + px / kx, dist, bearing: ((Math.round(bearing) % 360) + 360) % 360 };
            }
          }
          if (best) { t.lat = best.lat; t.lng = best.lng; t.bearing = best.bearing; t.snappedM = Math.round(best.dist); }
          t.atStation = stations.some(([slat, slng]) => distanceKm(t.lat, t.lng, slat, slng) < 0.25);
        }
      }
    } catch { /* unsnapped is fine */ }
  }

  return json({ trains, total: all.length, matchedTotal, summary, errors, updatedAt: new Date().toISOString() });
}
