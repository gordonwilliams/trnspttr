import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  loadRailcams, railcamCountry, railcamKey, type Railcam, type RailcamsData,
} from '../lib/railcams';
import { haversineKm } from '../lib/freightPredictions';

// ---- "Next train" countdown for cams on live-feed lines ----
// Gordon's idea: while watching South Yarra / Sunshine, show the next
// train due past the camera with a time to arrival, auto-updating.
// Data is the same /api/trains live feed as the Live tab (VIC PTV).
// The feed gives position/bearing/route/destination but no speed, so
// ETA is estimated from distance at a typical line speed — always
// labelled "~". Only routes that actually pass the cam are counted
// (plenty of other lines run nearby in inner Melbourne). To add a cam,
// add its id + passing routes here; it needs live-feed coverage.
const NEXT_TRAIN_ROUTES: Record<string, string[]> = {
  'south-yarra': ['Sandringham', 'Frankston', 'Pakenham', 'Cranbourne', 'Traralgon', 'Bairnsdale'],
  sunshine: ['Sunbury', 'Ballarat', 'Bendigo', 'Geelong', 'Warrnambool', 'Ararat', 'Maryborough', 'Echuca', 'Swan Hill'],
};

// Booked freight paths past each cam (Gordon spotted a freight on the
// Sunshine cam that the passenger-only board knew nothing about).
// Corridors verified against their rail polylines 2026-12-29:
// South Yarra — Gippsland + Westall–Craigieburn lines pass 0.01 km
// from the cam. Sunshine — Sydney–Melbourne standard gauge and the
// Vic Brooklyn/Port/Sunbury routes pass 0.13 km away; Melbourne–
// Adelaide and the Vic Werribee/Merbein routes run via Brooklyn
// ~1.9 km south of the cam, so those are labelled as nearby rather
// than in frame. Everything else is >6 km away and excluded.
interface FreightCorridorRef { file: string; label: string; nearby?: string }
const NEXT_FREIGHT_CORRIDORS: Record<string, FreightCorridorRef[]> = {
  'south-yarra': [
    { file: '/freight-vic-gippsland-2016.json', label: 'Melbourne–Gippsland (Maryvale paper train, 2016)' },
    { file: '/freight-vic-westall-craigieburn-2016.json', label: 'Westall–Craigieburn (2016)' },
  ],
  sunshine: [
    { file: '/freight-sydney-melbourne.json', label: 'Sydney–Melbourne (ARTC booked paths)' },
    { file: '/freight-vic-brooklyn-2016.json', label: 'Craigieburn–Brooklyn Hanson (2016)' },
    { file: '/freight-vic-port-2016.json', label: 'Craigieburn–Melbourne Port (2016)' },
    { file: '/freight-vic-sunbury-2016.json', label: 'Melbourne–Sunbury (2016)' },
    { file: '/freight-melbourne-adelaide.json', label: 'Melbourne–Adelaide (ARTC booked paths)', nearby: 'passes ~2 km south via Brooklyn' },
    { file: '/freight-vic-werribee-2016.json', label: 'Melbourne–Werribee (2016)', nearby: 'passes ~2 km south via Brooklyn' },
    { file: '/freight-vic-merbein-2016.json', label: 'Melbourne–Merbein (Mildura line, 2016)', nearby: 'passes ~2 km south via Brooklyn' },
  ],
};

interface FreightPathData {
  no: string; day: number; operator: string; commodity: string;
  from: string; to: string; stops: [string, number][];
}
interface FreightFileData {
  paths: FreightPathData[];
  line?: [number, number][];
  pointKm?: Record<string, number>;
}
// One booked passing of the cam: passMins is minutes since midnight
// (Melbourne time) on the path's start day, may exceed 1440 for
// overnight/multi-day paths — same convention as the Live tab.
interface FreightPassing {
  key: string;
  title: string;
  corridor: string;
  nearby?: string;
  day: number;
  passMins: number;
}

// Arc-length km of the point on the corridor line nearest the cam,
// plus how far that point is from the cam.
function camKmOnLine(
  line: [number, number][], camLat: number, camLng: number,
): { km: number; distKm: number } | null {
  if (line.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    cum.push(cum[i - 1] + haversineKm(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  }
  const latRad = (camLat * Math.PI) / 180;
  const xy = (p: [number, number]): [number, number] => [
    (p[1] - camLng) * 111.32 * Math.cos(latRad),
    (p[0] - camLat) * 110.57,
  ];
  let best = { km: 0, distKm: Infinity };
  for (let i = 0; i < line.length - 1; i++) {
    const [ax, ay] = xy(line[i]);
    const [bx, by] = xy(line[i + 1]);
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
    const distKm = Math.hypot(ax + dx * t, ay + dy * t);
    if (distKm < best.distKm) {
      best = { km: cum[i] + t * (cum[i + 1] - cum[i]), distKm };
    }
  }
  return best;
}

function freightPassingsFor(
  ref: FreightCorridorRef, data: FreightFileData, cam: Railcam,
): FreightPassing[] {
  if (!data.line || !data.pointKm || cam.lat == null || cam.lng == null) return [];
  const onLine = camKmOnLine(data.line, cam.lat, cam.lng);
  // Safety net: a corridor whose line doesn't come near the cam
  // contributes nothing, whatever the config above says.
  if (!onLine || onLine.distKm > 2.5) return [];
  const out: FreightPassing[] = [];
  for (const path of data.paths) {
    // Find the timing-point segment whose arc-length range brackets
    // the cam, and interpolate the booked passing time along it.
    // Paths whose stops never reach the cam (e.g. terminating short
    // of it) are skipped — no extrapolation.
    let passMins: number | null = null;
    for (let i = 0; i < path.stops.length - 1; i++) {
      const [aName, aMins] = path.stops[i];
      const [bName, bMins] = path.stops[i + 1];
      const aKm = data.pointKm[aName];
      const bKm = data.pointKm[bName];
      if (aKm == null || bKm == null || aKm === bKm) continue;
      if (onLine.km < Math.min(aKm, bKm) || onLine.km > Math.max(aKm, bKm)) continue;
      passMins = aMins + (bMins - aMins) * ((onLine.km - aKm) / (bKm - aKm));
      break;
    }
    if (passMins == null) continue;
    out.push({
      key: `${ref.file}|${path.no}|${path.day}|${Math.round(passMins)}`,
      title: `${path.no} ${path.operator} to ${path.to}`,
      corridor: ref.label,
      nearby: ref.nearby,
      day: path.day,
      passMins,
    });
  }
  return out;
}

// Freight JSON cached per session (module-level, survives tab
// switches); ETAs are then recomputed locally on the board's tick,
// never refetched on the 5s passenger poll.
const freightPassingsCache = new Map<string, Promise<FreightPassing[]>>();
function loadFreightPassings(cam: Railcam): Promise<FreightPassing[]> {
  const camId = cam.id ?? '';
  let cached = freightPassingsCache.get(camId);
  if (!cached) {
    cached = Promise.all(
      (NEXT_FREIGHT_CORRIDORS[camId] ?? []).map(async (ref) => {
        const res = await fetch(ref.file);
        if (!res.ok) throw new Error(ref.file);
        return freightPassingsFor(ref, (await res.json()) as FreightFileData, cam);
      }),
    ).then((lists) => lists.flat());
    // Don't cache a failure for the whole session.
    cached.catch(() => freightPassingsCache.delete(camId));
    freightPassingsCache.set(camId, cached);
  }
  return cached;
}

function melbourneDayMins(now: Date): { day: number; mins: number; date: string } {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne', weekday: 'short',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    mins: (Number(get('hour')) % 24) * 60 + Number(get('minute')) + Number(get('second')) / 60,
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

interface FreightDue extends FreightPassing { etaAt: number; deltaMin: number }

// Freight due at the cam: booked within the last 30 min (freight
// runs early/late and is long — it may be passing now, which is how
// Gordon's 9721V sighting identifies itself) through the next 12 h.
// Also returns the next booked freight beyond 12 h, for the quiet
// message. Multi-day paths handled via start-day offsets.
function freightDueAt(
  passings: FreightPassing[], nowMs: number,
): { due: FreightDue[]; nextBeyond: FreightDue | null } {
  const { day, mins } = melbourneDayMins(new Date(nowMs));
  const all: FreightDue[] = [];
  for (const p of passings) {
    for (let offset = -3; offset <= 8; offset++) {
      if (p.day !== (((day + offset) % 7) + 7) % 7) continue;
      const deltaMin = offset * 1440 + p.passMins - mins;
      if (deltaMin < -30 || deltaMin > 8 * 1440) continue;
      all.push({ ...p, deltaMin, etaAt: nowMs + deltaMin * 60000 });
    }
  }
  all.sort((a, b) => a.deltaMin - b.deltaMin);
  return {
    due: all.filter((f) => f.deltaMin <= 12 * 60).slice(0, 2),
    nextBeyond: all.find((f) => f.deltaMin > 12 * 60) ?? null,
  };
}

function freightEtaText(f: FreightDue, withWeekday = false): string {
  const clock = new Date(f.etaAt).toLocaleTimeString('en-AU', {
    timeZone: 'Australia/Melbourne', hour: 'numeric', minute: '2-digit',
  });
  const when = withWeekday
    ? `${new Date(f.etaAt).toLocaleDateString('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'short' })} ~${clock}`
    : `~${clock}`;
  if (f.deltaMin < -2) return `was due ${when} — may be passing now`;
  if (f.deltaMin <= 2) return `due now (${when})`;
  if (f.deltaMin < 90) return `due in ~${Math.round(f.deltaMin)} min (${when})`;
  const h = Math.floor(f.deltaMin / 60);
  const m = Math.round(f.deltaMin % 60);
  return `due ${when} (in ~${h}h${m ? ` ${m}m` : ''})`;
}

interface FeedTrain {
  mode: string;
  label: string;
  route: string | null;
  destination: string | null;
  lat: number;
  lng: number;
  bearing: number | null;
  distanceKm: number;
  atStation?: boolean;
}

interface NextTrain {
  key: string;
  title: string;
  etaAt: number; // epoch ms, estimated
  distanceKm: number;
  passing: boolean;
  speedKmh: number;
  fetchedAt: number;
}

function bearingTo(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function estimateNextTrains(cam: Railcam, trains: FeedTrain[], now: number): NextTrain[] {
  const routes = NEXT_TRAIN_ROUTES[cam.id ?? ''] ?? [];
  const seen = new Set<string>();
  const out: NextTrain[] = [];
  for (const t of trains) {
    if (!t.route || !routes.includes(t.route)) continue;
    if (seen.has(t.label)) continue; // feed sometimes duplicates a set
    seen.add(t.label);
    const dist = t.distanceKm;
    if (dist > 14) continue;
    // Approaching? Train's bearing should roughly point at the cam.
    // Very close trains count as passing whatever the bearing says.
    const passing = dist < 0.4;
    if (!passing && t.bearing != null && cam.lat != null && cam.lng != null) {
      const toCam = bearingTo(t.lat, t.lng, cam.lat, cam.lng);
      const diff = Math.abs(((t.bearing - toCam + 540) % 360) - 180);
      if (diff > 75) continue; // heading away / on a diverging line
    }
    // Straight-line distance understates track distance; typical
    // average speeds incl. stops: Metro ~42, V/Line ~65 km/h.
    const speedKmh = t.mode === 'V/Line' ? 65 : 42;
    let etaMin = (dist * 1.2) / speedKmh * 60;
    if (t.atStation && dist > 0.5) etaMin += 0.7; // dwell + getting away
    if (!passing && etaMin > 20) continue;
    const dest = t.destination && t.destination !== t.route
      ? ` to ${t.destination}` : '';
    out.push({
      key: t.label,
      title: `${t.mode === 'V/Line' ? 'V/Line ' : ''}${t.route} line${dest}`,
      etaAt: now + etaMin * 60000,
      distanceKm: dist,
      passing,
      speedKmh,
      fetchedAt: now,
    });
  }
  return out.sort((a, b) => a.etaAt - b.etaAt).slice(0, 3);
}

function etaText(train: NextTrain, now: number): string {
  if (train.passing) return 'passing now! 👀';
  const mins = (train.etaAt - now) / 60000;
  const clock = new Date(train.etaAt).toLocaleTimeString('en-AU', {
    hour: 'numeric', minute: '2-digit',
  });
  const secs = Math.max(0, Math.round((train.etaAt - now) / 1000));
  if (secs < 45) return `due any moment (~${clock})`;
  if (secs < 180) return `arriving in ~${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s (${clock})`;
  return `arriving in ~${Math.round(mins)} min (${clock})`;
}

function NextTrainBoard({ cam }: { cam: Railcam }) {
  const [next, setNext] = useState<NextTrain[] | null>(null);
  const [failures, setFailures] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [freight, setFreight] = useState<FreightPassing[] | null>(null);
  const [freightFailed, setFreightFailed] = useState(false);

  // Booked freight: loaded once (cached per session), ETAs recomputed
  // locally on each tick below — no refetch on the 5s poll.
  useEffect(() => {
    let alive = true;
    loadFreightPassings(cam)
      .then((passings) => { if (alive) setFreight(passings); })
      .catch(() => { if (alive) setFreightFailed(true); });
    return () => { alive = false; };
  }, [cam]);

  useEffect(() => {
    let alive = true;
    let inFlight = false;
    // board=1: server fetches only the VIC feeds and skips map snapping,
    // so this answers in well under a second instead of ~4s fetching
    // every national feed. lines= restricts to routes past this cam.
    const routes = NEXT_TRAIN_ROUTES[cam.id ?? ''] ?? [];
    const lines = routes.flatMap((r) => [`Metro|${r}`, `V/Line|${r}`]).join(',');
    const load = async () => {
      // Single in-flight request: the API can take seconds on a phone
      // connection, and overlapping 5s polls piled up and failed,
      // which showed a false "live times unavailable".
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(
          `/api/trains?lat=${cam.lat}&lng=${cam.lng}&board=1&lines=${encodeURIComponent(lines)}`,
          { cache: 'no-store', signal: AbortSignal.timeout(15000) },
        );
        if (!res.ok) throw new Error('feed');
        const data = await res.json();
        if (!alive) return;
        setNext(estimateNextTrains(cam, data.trains ?? [], Date.now()));
        setFailures(0);
      } catch {
        // Transient failure: keep the last good board and retry on the
        // next poll. Only repeated failures with no data ever received
        // count as "unavailable".
        if (alive) setFailures((f) => f + 1);
      } finally {
        inFlight = false;
      }
    };
    load();
    const poll = window.setInterval(load, 5000);
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      alive = false;
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [cam]);

  let passenger: ReactNode;
  if (!next && failures >= 3) {
    passenger = (
      <div className="muted small">
        🚂 Next train: live times unavailable right now — keep watching!
      </div>
    );
  } else if (!next) {
    passenger = <div className="muted small">🚂 Next train: checking live trains…</div>;
  } else if (next.length === 0) {
    passenger = (
      <div>
        🚂 <strong>Next train:</strong> none due past the camera in the next ~20 min
      </div>
    );
  } else {
    const [first, ...rest] = next;
    passenger = (
      <>
        <div>
          🚂 <strong>Next train:</strong> {first.title} — <strong>{etaText(first, now)}</strong>
          {!first.passing && (
            <span className="muted small"> · {Math.max(0, first.distanceKm - ((now - first.fetchedAt) / 3600000) * (first.speedKmh / 1.2)).toFixed(1)} km away</span>
          )}
        </div>
        {rest.map((t) => (
          <div key={t.key} className="muted small">
            then {t.title} — {etaText(t, now)}
          </div>
        ))}
        <div className="muted small">
          Estimated from live train positions — times are approximate.
          {failures > 0 && ' Reconnecting to live times…'}
        </div>
      </>
    );
  }

  // Booked freight gets its own line under the live passenger trains,
  // shown even when a passenger train is due sooner.
  let freightBoard: ReactNode = null;
  if (freightFailed) {
    freightBoard = (
      <div className="muted small">🚂 Next freight: booked paths unavailable right now.</div>
    );
  } else if (freight) {
    const { due, nextBeyond } = freightDueAt(freight, now);
    // One-off fire warning, same as the Live tab (Tue 29 Dec 2026).
    const fireWarning = melbourneDayMins(new Date(now)).date === '2026-12-29'
      && due.some((f) => f.corridor.startsWith('Melbourne–Adelaide'));
    freightBoard = due.length === 0 ? (
      <div className="muted small">
        🚂 <strong>Next freight (booked path, estimate):</strong> none booked
        in the next 12 h
        {nextBeyond && <> — next is {nextBeyond.title}, {freightEtaText(nextBeyond, true)}</>}.
      </div>
    ) : (
      <>
        <div>
          🚂 <strong>Next freight (booked path, estimate):</strong> {due[0].title} —{' '}
          <strong>{freightEtaText(due[0])}</strong>
          {due[0].nearby && <span className="muted small"> · {due[0].nearby}</span>}
        </div>
        {due[1] && (
          <div className="muted small">
            then freight {due[1].title} — {freightEtaText(due[1])}
            {due[1].nearby && <> · {due[1].nearby}</>}
          </div>
        )}
        <div className="muted small">
          {due[0].corridor} · booked path only — freight may run early, late or not at all.
          {fireWarning && (
            <> ⚠️ Freight through catastrophic fire districts is cancelled today —
            Melbourne–Adelaide paths are unlikely to be running.</>
          )}
        </div>
      </>
    );
  }

  return (
    <div className="railcam-next">
      {passenger}
      {freightBoard}
    </div>
  );
}



// ---- UK "Next train" board (railinfo/Darwin estimated) ----
interface UkBoardTrain { operator: string; label: string; destination: string; delayMin: number | null; nextStation: string; nextEst: string; passing?: boolean }
function UkNextTrainBoard({ cam }: { cam: Railcam }) {
  const [trains, setTrains] = useState<UkBoardTrain[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/trains?lat=${cam.lat}&lng=${cam.lng}&ukcrs=${cam.crs}`,
          { cache: 'no-store', signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error('feed');
        const data = await res.json();
        if (alive) { setTrains(data.board ?? []); setFailed(false); }
      } catch { if (alive) setFailed(true); }
    };
    load();
    const poll = window.setInterval(load, 30000);
    return () => { alive = false; window.clearInterval(poll); };
  }, [cam]);
  if (!trains) return <div className="railcam-next muted small">🚂 Next train: {failed ? 'live times unavailable right now — keep watching!' : 'checking live trains…'}</div>;
  if (!trains.length) return (
    <div className="railcam-next">
      <div>🚂 <strong>Next train:</strong> none currently heading for {cam.name} in the live feed</div>
      <div className="muted small">Estimated from signalling (Darwin via railinfo.uk) — freight passes too, unannounced.</div>
    </div>);
  const [first, ...rest] = trains;
  const delay = (d: number | null) => d == null ? '' : d > 0 ? ` · ${d} min late` : d < 0 ? ` · ${-d} min early` : ' · on time';
  return (
    <div className="railcam-next">
      <div>🚂 <strong>Next train:</strong> {first.operator} to {first.destination} — <strong>{first.passing ? 'passing now' : `~${first.nextEst}`}</strong>{delay(first.delayMin)}</div>
      {rest.map((t, i) => (
        <div key={i} className="muted small">then {t.operator} to {t.destination} — {t.passing ? 'passing now' : `~${t.nextEst}`}{delay(t.delayMin)}</div>
      ))}
      <div className="muted small">Estimated from signalling (Darwin via railinfo.uk) — times approximate. Freight passes too, unannounced.</div>
    </div>
  );
}

// ---- Scheduled "Next train" board for cams without a live feed ----
// Pōkeno (NZ): Te Huia + Northern Explorer pass the camera; passings are
// interpolated from the published timetables in heritage.json (the same
// data behind the Live tab's estimated NZ pins), in NZ time. Freight
// passes too but KiwiRail publishes no freight times.
const SCHEDULED_CAMS: Record<string, { railways: string[]; timeZone: string }> = {
  pokeno: { railways: ['Te Huia', 'Northern Explorer'], timeZone: 'Pacific/Auckland' },
};

interface SchedStation { name: string; lat: number; lng: number }
interface SchedJourney { from: number; to: number; dep: string; arr: string; days: string; dates?: string[]; exceptDates?: string[]; fromDate?: string; toDate?: string }
interface SchedRailway {
  name: string; state: string; closedMonthDays?: string[]; closedDates?: string[];
  stations: SchedStation[]; journeys: SchedJourney[];
}
interface SchedPassing { key: string; title: string; at: number }

function schedDayMatches(days: string, day: number): boolean {
  if (days === 'daily') return true;
  const map: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  return days.split(',').some((part) => {
    const [a, b] = part.trim().split('-');
    if (b === undefined) return map[a] === day;
    // Range like sat-sun / mon-fri / wed-sun (wraps over Sunday).
    let d = map[a];
    for (;;) { if (d === day) return true; if (d === map[b]) return false; d = (d + 1) % 7; }
  });
}

function scheduledPassings(
  cam: Railcam, railways: SchedRailway[], nowMs: number,
): SchedPassing[] {
  const cfg = SCHEDULED_CAMS[cam.id ?? ''];
  if (!cfg || cam.lat == null || cam.lng == null) return [];
  const out: SchedPassing[] = [];
  // Check today and the next two days in the cam's timezone.
  for (let offset = 0; offset < 14; offset++) {
    const probe = new Date(nowMs + offset * 86400000);
    const parts = new Intl.DateTimeFormat('en-AU', {
      timeZone: cfg.timeZone, weekday: 'short', year: 'numeric',
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      second: '2-digit', hour12: false,
    }).formatToParts(probe);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const dateStr = `${get('year')}-${get('month')}-${get('day')}`;
    const monthDay = `${get('month')}-${get('day')}`;
    // Minutes since cam-local midnight right now (for offset 0), so a
    // passing at passMins is (passMins - nowMins) minutes from nowMs.
    const nowMins = Number(get('hour')) % 24 * 60 + Number(get('minute')) + Number(get('second')) / 60;
    for (const r of railways) {
      if (!cfg.railways.includes(r.name)) continue;
      if (r.closedMonthDays?.includes(monthDay)) continue;
      if (r.closedDates?.includes(dateStr)) continue;
      for (const j of r.journeys) {
        if (j.dates && !j.dates.includes(dateStr)) continue;
        if (j.fromDate && dateStr < j.fromDate) continue;
        if (j.toDate && dateStr > j.toDate) continue;
        if (j.exceptDates?.includes(dateStr)) continue;
        if (!schedDayMatches(j.days, day)) continue;
        // Walk the leg's station segments; find where the cam sits.
        const step = j.to > j.from ? 1 : -1;
        const legMins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
        const dep = legMins(j.dep);
        const arr = legMins(j.arr);
        let best: { frac: number; distKm: number } | null = null;
        for (let i = j.from; i !== j.to; i += step) {
          const a = r.stations[i];
          const b = r.stations[i + step];
          const kx = 111.32 * Math.cos((cam.lat * Math.PI) / 180);
          const ax = (a.lng - cam.lng) * kx, ay = (a.lat - cam.lat) * 110.57;
          const bx = (b.lng - cam.lng) * kx, by = (b.lat - cam.lat) * 110.57;
          const dx = bx - ax, dy = by - ay;
          const lenSq = dx * dx + dy * dy;
          const t = lenSq > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq)) : 0;
          const distKm = Math.hypot(ax + dx * t, ay + dy * t);
          const frac = (Math.abs(i - j.from) + t) / Math.abs(j.to - j.from);
          if (!best || distKm < best.distKm) best = { frac, distKm };
        }
        if (!best || best.distKm > 6) continue; // cam not on this leg
        const passMins = dep + best.frac * (arr - dep);
        const at = nowMs + (offset * 1440 + passMins - nowMins) * 60000;
        if (at < nowMs - 5 * 60000) continue;
        out.push({
          key: `${r.name}-${dateStr}-${j.dep}-${j.from}-${j.to}`,
          title: `${r.name} to ${r.stations[j.to > j.from ? r.stations.length - 1 : 0].name}`,
          at,
        });
      }
    }
  }
  // Legs of one service each produce a passing; keep the closest few,
  // deduped by title within 20 minutes.
  const sorted = out.sort((a, b) => a.at - b.at);
  const kept: SchedPassing[] = [];
  for (const p of sorted) {
    if (kept.some((k) => k.title === p.title && Math.abs(k.at - p.at) < 20 * 60000)) continue;
    kept.push(p);
    if (kept.length >= 3) break;
  }
  return kept;
}

function ScheduledBoard({ cam }: { cam: Railcam }) {
  const [railways, setRailways] = useState<SchedRailway[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let alive = true;
    fetch(`/heritage.json?v=${Date.now()}`)
      .then((res) => { if (!res.ok) throw new Error('heritage'); return res.json(); })
      .then((data) => { if (alive) setRailways(data.railways ?? []); })
      .catch(() => { if (alive) setFailed(true); });
    const tick = window.setInterval(() => setNow(Date.now()), 30000);
    return () => { alive = false; window.clearInterval(tick); };
  }, [cam]);

  if (failed) {
    return <div className="railcam-next muted small">🚂 Next train: timetable unavailable right now — keep watching!</div>;
  }
  if (!railways) {
    return <div className="railcam-next muted small">🚂 Next train: checking the timetable…</div>;
  }
  const cfg = SCHEDULED_CAMS[cam.id ?? ''];
  const passings = scheduledPassings(cam, railways, now);
  const fmt = (at: number) => new Intl.DateTimeFormat('en-NZ', {
    timeZone: cfg.timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit',
  }).format(new Date(at));
  const inText = (at: number) => {
    const mins = Math.round((at - now) / 60000);
    if (mins <= 0) return 'due now 👀';
    if (mins < 60) return `in ~${mins} min`;
    const h = Math.floor(mins / 60);
    if (h >= 48) return `in ~${Math.floor(h / 24)}d ${h % 24}h`;
    return `in ~${h}h ${String(mins % 60).padStart(2, '0')}m`;
  };
  return (
    <div className="railcam-next">
      {passings.length === 0 ? (
        <div>🚂 <strong>Next train:</strong> no scheduled passenger trains in the next two weeks — freight still passes, but KiwiRail publishes no freight times.</div>
      ) : (
        <>
          <div>
            🚂 <strong>Next train:</strong> {passings[0].title} —{' '}
            <strong>{inText(passings[0].at)}</strong>
            <span className="muted small"> · ~{fmt(passings[0].at)} NZ time</span>
          </div>
          {passings.slice(1).map((p) => (
            <div key={p.key} className="muted small">
              then {p.title} — {inText(p.at)} (~{fmt(p.at)} NZ time)
            </div>
          ))}
          <div className="muted small">
            From published timetables — trains may run early or late. KiwiRail freight passes several times a day too — unpublished, so keep watching.
          </div>
        </>
      )}
    </div>
  );
}

function CamCard({ cam, focused, channelCamCount }: { cam: Railcam; focused: boolean; channelCamCount: number }) {
  const [playing, setPlaying] = useState(focused);
  const cardRef = useRef<HTMLElement | null>(null);

  // Arriving from a 📹 map marker: start playing and bring the card into view.
  useEffect(() => {
    if (!focused) return;
    setPlaying(true);
    const t = window.setTimeout(
      () => cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      150,
    );
    return () => window.clearTimeout(t);
  }, [focused]);
  const [thumbOk, setThumbOk] = useState(true);
  const liveUrl = `https://www.youtube.com/channel/${cam.channelId}/live`;
  // Single-cam channels use the channel live embed (survives stream
  // restarts). Multi-cam channels (e.g. Virtual Railfan) must embed the
  // specific video, or every card would play the channel's one featured
  // stream; the weekly railcam check refreshes stale video IDs.
  const embedUrl = channelCamCount > 1
    ? `https://www.youtube-nocookie.com/embed/${cam.videoId}?autoplay=1&mute=1&playsinline=1&rel=0`
    : `https://www.youtube-nocookie.com/embed/live_stream?channel=${cam.channelId}` +
      '&autoplay=1&mute=1&playsinline=1&rel=0';
  const country = railcamCountry(cam);

  return (
    <article ref={cardRef} className={`card railcam-card${focused ? ' railcam-card--focused' : ''}`}>
      <h3>
        📹 {cam.name} <span className="pill pill-green">● Live</span>
      </h3>
      <p className="muted small">
        {cam.location} ({country === 'Australia' ? cam.state : `${cam.state}, ${country}`}) · {cam.lines}
        {cam.audio ? ' · 🔊 sound' : ' · 🔇 no sound'}
      </p>

      {playing ? (
        <div className="railcam-player">
          <iframe
            src={embedUrl}
            title={`${cam.name} live railcam`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : (
        <button
          type="button"
          className="railcam-thumb"
          onClick={() => setPlaying(true)}
          aria-label={`Watch ${cam.name} railcam live`}
        >
          {thumbOk ? (
            <img
              src={`https://i.ytimg.com/vi/${cam.videoId}/hqdefault.jpg`}
              alt=""
              loading="lazy"
              onError={() => setThumbOk(false)}
            />
          ) : (
            <span className="railcam-thumb-fallback" aria-hidden="true">📹</span>
          )}
          <span className="railcam-watch">▶ Watch live</span>
        </button>
      )}

      {playing && cam.id && NEXT_TRAIN_ROUTES[cam.id] && <NextTrainBoard cam={cam} />}
      {playing && cam.id && SCHEDULED_CAMS[cam.id] && <ScheduledBoard cam={cam} />}
      {playing && cam.crs && <UkNextTrainBoard cam={cam} />}

      <p>{cam.notes}</p>
      <p className="muted small">
        Stream courtesy of{' '}
        <a href={cam.channelUrl} target="_blank" rel="noreferrer">
          {cam.streamer}
        </a>{' '}
        on YouTube — not affiliated with TRNSPTTR. If the player stays black, the stream may be
        restarting; try{' '}
        <a href={liveUrl} target="_blank" rel="noreferrer">
          watching on YouTube
        </a>
        .
      </p>
      <p>
        <a className="btn btn-small" href={liveUrl} target="_blank" rel="noreferrer">
          Watch on YouTube ↗
        </a>
      </p>
    </article>
  );
}

const SELECTED_KEY = 'trnspttr-railcam-selected';

function storedSelection(): string[] | null {
  try {
    const raw = localStorage.getItem(SELECTED_KEY);
    return raw ? (JSON.parse(raw) as string[]) : null;
  } catch {
    return null;
  }
}

export default function Railcams({ focusChannelId }: { focusChannelId?: string | null }) {
  const [data, setData] = useState<RailcamsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Ticked cams (railcamKeys), remembered on this device. Default (first
  // visit): Australian cams only, per Gordon's direction — world cams are
  // opt-in via the tree menu at the bottom of the tab.
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['Australia']));

  useEffect(() => {
    loadRailcams()
      .then((d) => {
        setData(d);
        const stored = storedSelection();
        const initial = stored
          ? new Set(stored.filter((id) => d.cams.some((c) => railcamKey(c) === id)))
          : new Set(
              d.cams.filter((c) => railcamCountry(c) === 'Australia').map((c) => railcamKey(c)),
            );
        // Arriving from a map marker (incl. a world cam): make sure that
        // cam is ticked and its country expanded so its card exists.
        if (focusChannelId) {
          const focusCam = d.cams.find((c) => railcamKey(c) === focusChannelId);
          if (focusCam) {
            initial.add(railcamKey(focusCam));
            setExpanded((prev) => new Set(prev).add(railcamCountry(focusCam)));
          }
        }
        setSelected(initial);
      })
      .catch(() => setError('Railcams are unavailable right now.'));
    // focusChannelId is read once on mount: App remounts/keys this tab per
    // marker tap, and later ticks must not be overridden.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // If a marker tap arrives while the tab is already mounted with data.
  useEffect(() => {
    if (!data || !focusChannelId) return;
    const focusCam = data.cams.find((c) => railcamKey(c) === focusChannelId);
    if (!focusCam) return;
    setSelected((prev) => {
      if (!prev || prev.has(railcamKey(focusCam))) return prev;
      const next = new Set(prev).add(railcamKey(focusCam));
      try { localStorage.setItem(SELECTED_KEY, JSON.stringify([...next])); } catch { /* private mode */ }
      return next;
    });
    setExpanded((prev) => new Set(prev).add(railcamCountry(focusCam)));
  }, [data, focusChannelId]);

  const toggleCams = (ids: string[], on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev ?? []);
      for (const id of ids) {
        if (on) next.add(id); else next.delete(id);
      }
      try { localStorage.setItem(SELECTED_KEY, JSON.stringify([...next])); } catch { /* private mode */ }
      return next;
    });
  };

  // Country → cams tree; Australia first, then alphabetical.
  const tree = useMemo(() => {
    if (!data) return [];
    const byCountry = new Map<string, Railcam[]>();
    for (const cam of data.cams) {
      const country = railcamCountry(cam);
      if (!byCountry.has(country)) byCountry.set(country, []);
      byCountry.get(country)!.push(cam);
    }
    return [...byCountry.entries()]
      .sort(([a], [b]) =>
        a === 'Australia' ? -1 : b === 'Australia' ? 1 : a.localeCompare(b))
      .map(([country, cams]) => ({ country, cams }));
  }, [data]);

  const visibleCams = data && selected
    ? data.cams.filter((c) => selected.has(railcamKey(c)))
    : [];

  const treeRow = (
    label: string, count: number, depth: number, ids: string[],
    expandKey: string | null,
  ) => {
    const ticked = ids.filter((id) => selected?.has(id)).length;
    const isOpen = expandKey ? expanded.has(expandKey) : false;
    return (
      <div className="live-tree-row" style={{ paddingLeft: depth * 22 }} key={expandKey ?? ids[0]}>
        {expandKey ? (
          <button
            type="button" className="live-tree-toggle"
            aria-expanded={isOpen} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${label}`}
            onClick={() => setExpanded((prev) => {
              const next = new Set(prev);
              if (next.has(expandKey)) next.delete(expandKey); else next.add(expandKey);
              return next;
            })}
          >{isOpen ? '▾' : '▸'}</button>
        ) : <span className="live-tree-toggle" />}
        <input
          type="checkbox"
          checked={ids.length > 0 && ticked === ids.length}
          ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < ids.length; }}
          onChange={(e) => toggleCams(ids, e.target.checked)}
          aria-label={`Show ${label}`}
        />
        <span className={depth === 0 ? 'live-tree-state' : undefined}>{label}</span>
        {depth === 0 && <span className="live-tree-count">{count}</span>}
      </div>
    );
  };

  return (
    <section aria-label="Live railcams">
      <div className="card">
        <h2>📹 Live railcams</h2>
        <p className="muted small">
          Watch trains live from lineside cameras around Australia and the world, streamed
          by fellow enthusiasts on YouTube. Australian cams show by default — tick more
          countries in the menu at the bottom of this tab. Tap a cam to start watching —
          nothing plays (or uses your data) until you do.
          {data && <> · list updated {data.updated}</>}
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Loading railcams…</p>}
        {data && selected && visibleCams.length === 0 && (
          <p className="muted small">
            No cams ticked yet — open the menu at the bottom and tick a country.
          </p>
        )}
      </div>

      {visibleCams.map((cam) => (
        <CamCard
          key={railcamKey(cam)} cam={cam}
          focused={railcamKey(cam) === focusChannelId}
          channelCamCount={data?.cams.filter((c) => c.channelId === cam.channelId).length ?? 1}
        />
      ))}

      <div className="card">
        <h3>Know a railcam?</h3>
        <p className="muted small">
          We are especially keen to add NSW and interstate cams. If you know a live
          railcam on YouTube — in Australia or anywhere in the world — or you run one,
          tell us in Chat and we will add it here with full credit to the streamer.
        </p>
      </div>

      {data && (
        <div className="card">
          <h3>🌍 Choose railcams</h3>
          <p className="muted small" style={{ marginBottom: 0 }}>
            Tick a country (or individual cams) to show them above. Your ticks are
            remembered on this device. Every cam also has a 📹 marker on the Sightings
            Map — zoom out to find the world ones.
          </p>
          <div className="live-tree" aria-label="Choose railcam countries and cams">
            {tree.map(({ country, cams }) => (
              <div key={country}>
                {treeRow(country, cams.length, 0, cams.map((c) => railcamKey(c)), country)}
                {expanded.has(country) && cams.map((cam) =>
                  treeRow(`${cam.name} — ${cam.location}`, 1, 1, [railcamKey(cam)], null))}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
