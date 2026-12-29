import { useEffect, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { haversineKm } from '../lib/freightPredictions';
import { effectiveAccountType, isApproved, type Profile } from '../lib/types';

// ---- 📍 Lineside check-in (Supporter/Admin perk) ----
// Gordon's idea (2026-12-29): a spotter checks in with GPS anywhere
// along a railway line and gets a personal live arrivals board, like
// the railcam "Next train" board centred on them instead of a camera.
// First real Supporter perk: supporters and admins get full use,
// everyone else sees the card greyed out and labelled. There is no
// payment system yet — Supporter is assigned by the admin — so the
// greyed card explains the perk without promising a way to buy it.
// Privacy: the spot stays on this device. Nothing is posted, shared
// or sent anywhere except the same /api/trains lookup the Live tab
// already makes with the member's coordinates.

type RailSegment = [number, number, number, number];
export interface LinesideFreightCorridor { label: string; file: string; group: string }

interface Spot {
  lat: number;
  lng: number;
  snappedLat: number;
  snappedLng: number;
  distToLineKm: number | null;
  locality: string | null;
  localityKm: number | null;
}

// ---------- booked freight past the spot (adapted from Railcams) ----------
interface FreightPathData {
  no: string; day: number; operator: string; commodity: string;
  from: string; to: string; stops: [string, number][];
}
interface FreightFileData {
  paths: FreightPathData[];
  points?: Record<string, [number, number]>;
  line?: [number, number][];
  pointKm?: Record<string, number>;
}
interface FreightPassing {
  key: string;
  title: string;
  corridor: string;
  nearby?: string;
  day: number;
  passMins: number;
}
interface CorridorNear {
  label: string;
  distKm: number;
  passings: FreightPassing[];
  nearestPoint: { name: string; km: number } | null;
}

// Hunter Valley files are ~950 KB of coal paths; only download them
// when the spot is actually in that part of NSW.
function corridorWorthLoading(file: string, lat: number, lng: number): boolean {
  if (file.includes('hunter')) {
    return lat > -33.8 && lat < -28.8 && lng > 146.8 && lng < 152.4;
  }
  return true;
}

const freightFileCache = new Map<string, Promise<FreightFileData>>();
function loadFreightFile(file: string): Promise<FreightFileData> {
  let cached = freightFileCache.get(file);
  if (!cached) {
    cached = fetch(file).then(async (res) => {
      if (!res.ok) throw new Error(file);
      return (await res.json()) as FreightFileData;
    });
    cached.catch(() => freightFileCache.delete(file));
    freightFileCache.set(file, cached);
  }
  return cached;
}

// Arc-length km of the point on the corridor line nearest the spot,
// plus how far that point is from the spot.
function spotKmOnLine(
  line: [number, number][], lat: number, lng: number,
): { km: number; distKm: number } | null {
  if (line.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    cum.push(cum[i - 1] + haversineKm(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
  }
  const latRad = (lat * Math.PI) / 180;
  const xy = (p: [number, number]): [number, number] => [
    (p[1] - lng) * 111.32 * Math.cos(latRad),
    (p[0] - lat) * 110.57,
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

function corridorNearSpot(
  corridor: LinesideFreightCorridor, data: FreightFileData, lat: number, lng: number,
): CorridorNear | null {
  if (!data.line || !data.pointKm) return null;
  const onLine = spotKmOnLine(data.line, lat, lng);
  if (!onLine || onLine.distKm > 2.5) return null;
  const nearby = onLine.distKm > 1.5
    ? `passes ~${onLine.distKm.toFixed(1)} km away`
    : undefined;
  const passings: FreightPassing[] = [];
  for (const path of data.paths) {
    // Timing-point segment bracketing the spot; interpolate the booked
    // passing time along it. Paths terminating short of the spot are
    // skipped — no extrapolation.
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
    passings.push({
      key: `${corridor.file}|${path.no}|${path.day}|${Math.round(passMins)}`,
      title: `${path.no} ${path.operator} to ${path.to}`,
      corridor: corridor.label,
      nearby,
      day: path.day,
      passMins,
    });
  }
  let nearestPoint: CorridorNear['nearestPoint'] = null;
  for (const [name, [plat, plng]] of Object.entries(data.points ?? {})) {
    const km = haversineKm(lat, lng, plat, plng);
    if (!nearestPoint || km < nearestPoint.km) nearestPoint = { name, km };
  }
  return { label: corridor.label, distKm: onLine.distKm, passings, nearestPoint };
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

// ---------- live passenger trains heading for the spot ----------
interface FeedTrain {
  mode: string;
  label: string;
  route: string | null;
  destination: string | null;
  lat: number;
  lng: number;
  bearing: number | null;
  speedKmh: number | null;
  distanceKm: number;
}
interface NextTrain {
  key: string;
  title: string;
  etaAt: number;
  distanceKm: number;
  passing: boolean;
  speedKmh: number;
  fetchedAt: number;
}

const MODE_SPEED: Record<string, number> = {
  Metro: 42, 'V/Line': 65, 'Sydney Trains': 45, 'NSW TrainLink': 70,
  'Sydney Metro': 45, 'Queensland Rail': 50, 'Adelaide Metro': 40,
  'Canberra Light Rail': 25,
};

function bearingTo(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function estimateNextTrains(spot: Spot, trains: FeedTrain[], now: number): NextTrain[] {
  const seen = new Set<string>();
  const out: NextTrain[] = [];
  for (const t of trains) {
    const key = `${t.mode}|${t.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dist = haversineKm(spot.snappedLat, spot.snappedLng, t.lat, t.lng);
    if (dist > 16) continue;
    const passing = dist < 0.4;
    if (!passing && t.bearing != null) {
      const toSpot = bearingTo(t.lat, t.lng, spot.snappedLat, spot.snappedLng);
      const diff = Math.abs(((t.bearing - toSpot + 540) % 360) - 180);
      if (diff > 70) continue; // heading away
      // Cross-track: the train's line of travel should actually pass
      // near the spot, not on a parallel line kilometres away.
      if (Math.sin((diff * Math.PI) / 180) * dist > 0.8) continue;
    }
    const speedKmh = MODE_SPEED[t.mode] ?? 45;
    const etaMin = (dist * 1.2) / speedKmh * 60;
    if (!passing && etaMin > 25) continue;
    const dest = t.destination && t.destination !== t.route ? ` to ${t.destination}` : '';
    const route = t.route ? `${t.route} line` : t.mode;
    out.push({
      key,
      title: `${t.mode === 'Metro' || t.mode === 'Sydney Trains' ? '' : `${t.mode} `}${route}${dest}`,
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
  const clock = new Date(train.etaAt).toLocaleTimeString('en-AU', {
    hour: 'numeric', minute: '2-digit',
  });
  const secs = Math.max(0, Math.round((train.etaAt - now) / 1000));
  if (secs < 45) return `due any moment (~${clock})`;
  if (secs < 180) return `arriving in ~${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s (${clock})`;
  return `arriving in ~${Math.round(secs / 60)} min (${clock})`;
}

function inVictoria(lat: number, lng: number): boolean {
  return lat > -39.2 && lat < -33.9 && lng > 140.9 && lng < 150.0;
}

// Snap the spot onto the nearest bundled rail segment.
function snapSpot(
  lat: number, lng: number, segs: RailSegment[],
): { lat: number; lng: number; distKm: number } | null {
  let best: { lat: number; lng: number; distKm: number } | null = null;
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  for (const [lat1, lng1, lat2, lng2] of segs) {
    if (Math.abs(lat1 - lat) > 0.05 || Math.abs(lng1 - lng) > 0.05) continue;
    const ax = (lng1 - lng) * kx, ay = (lat1 - lat) * 110.57;
    const bx = (lng2 - lng) * kx, by = (lat2 - lat) * 110.57;
    const dx = bx - ax, dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (!lenSq) continue;
    const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    const px = ax + dx * f, py = ay + dy * f;
    const distKm = Math.hypot(px, py);
    if (!best || distKm < best.distKm) {
      best = { lat: lat + py / 110.57, lng: lng + px / kx, distKm };
    }
  }
  return best;
}

function LinesideBoard({
  spot, corridors, chosen, setChosen,
}: {
  spot: Spot;
  corridors: CorridorNear[] | null;
  chosen: string;
  setChosen: (label: string) => void;
}) {
  const [next, setNext] = useState<NextTrain[] | null>(null);
  const [failures, setFailures] = useState(0);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    let inFlight = false;
    // VIC spots use the fast board=1 mode (VIC feeds only, no server
    // snapping) so 5s polling stays snappy; other states use the full
    // national endpoint, single in-flight so slow polls never pile up.
    const vic = inVictoria(spot.lat, spot.lng);
    const url = `/api/trains?lat=${spot.snappedLat}&lng=${spot.snappedLng}${vic ? '&board=1' : ''}`;
    const load = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const res = await fetch(url, {
          cache: 'no-store', signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error('feed');
        const data = await res.json();
        if (!alive) return;
        setNext(estimateNextTrains(spot, data.trains ?? [], Date.now()));
        setFailures(0);
      } catch {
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
  }, [spot]);

  let passenger: ReactNode;
  if (!next && failures >= 3) {
    passenger = (
      <div className="muted small">🚂 Next train: live times unavailable right now.</div>
    );
  } else if (!next) {
    passenger = <div className="muted small">🚂 Next train: checking live trains…</div>;
  } else if (next.length === 0) {
    passenger = (
      <div>
        🚂 <strong>Next train:</strong> none heading for your spot in the next ~25 min
        {!inVictoria(spot.lat, spot.lng) && (
          <span className="muted small"> (live passenger coverage is best in VIC, NSW, QLD, SA and ACT; WA has no live feed)</span>
        )}
      </div>
    );
  } else {
    const [first, ...rest] = next;
    passenger = (
      <>
        <div>
          🚂 <strong>Next train past you:</strong> {first.title} —{' '}
          <strong>{etaText(first, now)}</strong>
          {!first.passing && (
            <span className="muted small">
              {' '}· {Math.max(0, first.distanceKm - ((now - first.fetchedAt) / 3600000) * (first.speedKmh / 1.2)).toFixed(1)} km away
            </span>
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

  let freightBoard: ReactNode = null;
  if (corridors === null) {
    freightBoard = <div className="muted small">🚂 Checking booked freight paths past your spot…</div>;
  } else if (corridors.length === 0) {
    freightBoard = (
      <div className="muted small">
        🚂 <strong>Next freight (booked path, estimate):</strong> no booked freight
        corridor runs past this spot.
      </div>
    );
  } else {
    const active = chosen === 'all'
      ? corridors
      : corridors.filter((c) => c.label === chosen);
    const passings = active.flatMap((c) => c.passings);
    const { due, nextBeyond } = freightDueAt(passings, now);
    const fireWarning = melbourneDayMins(new Date(now)).date === '2026-12-29'
      && due.some((f) => f.corridor === 'Melbourne–Adelaide');
    freightBoard = (
      <>
        {corridors.length > 1 && (
          <div className="row" style={{ margin: '6px 0' }}>
            <span className="muted small">Lines past you:</span>
            <button
              type="button"
              className={`btn btn-small${chosen === 'all' ? ' btn-primary' : ''}`}
              onClick={() => setChosen('all')}
            >All</button>
            {corridors.map((c) => (
              <button
                key={c.label}
                type="button"
                className={`btn btn-small${chosen === c.label ? ' btn-primary' : ''}`}
                onClick={() => setChosen(c.label)}
              >{c.label}</button>
            ))}
          </div>
        )}
        {due.length === 0 ? (
          <div className="muted small">
            🚂 <strong>Next freight (booked path, estimate):</strong> none booked
            past you in the next 12 h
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
        )}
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

export default function LinesideCheckin({
  profile, railSegmentsFor, freightCorridors,
}: {
  profile: Profile;
  railSegmentsFor: (points: { lat: number; lng: number }[]) => Promise<RailSegment[]>;
  freightCorridors: LinesideFreightCorridor[];
}) {
  const accountType = effectiveAccountType(profile);
  const entitled = isApproved(profile)
    && (profile.is_admin || accountType === 'supporter' || accountType === 'contributor');
  const [explain, setExplain] = useState(false);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [corridors, setCorridors] = useState<CorridorNear[] | null>(null);
  const [chosen, setChosen] = useState('all');
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [draft, setDraft] = useState<{ lat: number; lng: number } | null>(null);
  const pickMapRef = useRef<HTMLDivElement | null>(null);
  const pickLeafletRef = useRef<L.Map | null>(null);
  const pickMarkerRef = useRef<L.Marker | null>(null);

  const checkInAt = async (lat: number, lng: number) => {
    setLocating(true);
    setError(null);
    setCorridors(null);
    setChosen('all');
    try {
      const [segs, near] = await Promise.all([
        railSegmentsFor([{ lat, lng }]).catch(() => [] as RailSegment[]),
        Promise.all(
          freightCorridors
            .filter((c) => corridorWorthLoading(c.file, lat, lng))
            .map(async (c) => {
              try {
                return corridorNearSpot(c, await loadFreightFile(c.file), lat, lng);
              } catch {
                return null;
              }
            }),
        ),
      ]);
      const snapped = snapSpot(lat, lng, segs);
      const found = near
        .filter((c): c is CorridorNear => c !== null)
        .sort((a, b) => a.distKm - b.distKm);
      const nearestPoint = found
        .map((c) => c.nearestPoint)
        .filter((p): p is { name: string; km: number } => p !== null)
        .sort((a, b) => a.km - b.km)[0];
      setSpot({
        lat,
        lng,
        snappedLat: snapped?.lat ?? lat,
        snappedLng: snapped?.lng ?? lng,
        distToLineKm: snapped?.distKm ?? null,
        locality: nearestPoint && nearestPoint.km <= 20 ? nearestPoint.name : null,
        localityKm: nearestPoint?.km ?? null,
      });
      setCorridors(found);
      setPicking(false);
    } finally {
      setLocating(false);
    }
  };

  const checkInGps = () => {
    if (!navigator.geolocation) {
      setError('This browser does not support GPS — pick your spot on the map instead.');
      setPicking(true);
      return;
    }
    setLocating(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (p) => { void checkInAt(p.coords.latitude, p.coords.longitude); },
      () => {
        setLocating(false);
        setError('Could not get your GPS location — allow location access, or pick your spot on the map.');
        setPicking(true);
      },
      { timeout: 15000, enableHighAccuracy: true },
    );
  };

  // Manual pin picker (GPS denied, or planning a spot ahead).
  useEffect(() => {
    if (!picking || !pickMapRef.current || pickLeafletRef.current) return;
    const centre: [number, number] = spot
      ? [spot.lat, spot.lng]
      : [-37.8136, 144.9631];
    const map = L.map(pickMapRef.current).setView(centre, spot ? 14 : 11);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => {
      setDraft({ lat: e.latlng.lat, lng: e.latlng.lng });
      if (pickMarkerRef.current) {
        pickMarkerRef.current.setLatLng(e.latlng);
      } else {
        pickMarkerRef.current = L.marker(e.latlng).addTo(map);
      }
    });
    pickLeafletRef.current = map;
    return () => {
      map.remove();
      pickLeafletRef.current = null;
      pickMarkerRef.current = null;
    };
    // spot read once when the picker opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picking]);

  if (!entitled) {
    return (
      <div className="card lineside-card lineside-locked">
        <h2>
          📍 Lineside check-in{' '}
          <span className="pill pill-supporter">💛 Supporter perk</span>
        </h2>
        <p className="muted small">
          Check in lineside anywhere along a railway and get your own live
          arrivals board — next passenger train and next booked freight due
          past your exact spot, counting down.
        </p>
        <button
          type="button"
          className="btn btn-small"
          aria-expanded={explain}
          onClick={() => setExplain((o) => !o)}
        >
          🔒 Supporters &amp; admins only — what’s this?
        </button>
        {explain && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            Lineside check-in is a perk for TRNSPTTR Supporters (and the admin).
            Supporter accounts are assigned by Gordon while we work out the
            supporter programme — there’s nothing to buy in the app yet, and
            everything else on Live stays free for all members. Keen? Say so
            in Chat.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="card lineside-card">
      <h2>
        📍 Lineside check-in{' '}
        <span className="pill pill-supporter">💛 Supporter perk</span>
      </h2>
      {!spot && (
        <>
          <p className="muted small">
            Check in at your spotting spot and get a personal arrivals board:
            live passenger trains heading for you plus the next booked freight
            due past your exact spot. Your location stays on this device —
            it isn’t posted or shared anywhere.
          </p>
          <div className="row">
            <button
              type="button" className="btn btn-small btn-primary"
              onClick={checkInGps} disabled={locating}
            >
              {locating ? 'Finding you…' : '📍 Check in with GPS'}
            </button>
            <button
              type="button" className="btn btn-small"
              onClick={() => setPicking((o) => !o)} disabled={locating}
            >
              🗺️ Pick spot on map
            </button>
          </div>
        </>
      )}
      {error && <div className="error" role="alert">{error}</div>}
      {picking && (
        <>
          <p className="muted small">Tap the map where you’ll be standing lineside.</p>
          <div ref={pickMapRef} className="map map-picker" role="application" aria-label="Pick your lineside spot" />
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button" className="btn btn-small btn-primary"
              disabled={!draft || locating}
              onClick={() => draft && void checkInAt(draft.lat, draft.lng)}
            >
              {locating ? 'Checking in…' : 'Check in here'}
            </button>
            <button
              type="button" className="btn btn-small btn-ghost"
              onClick={() => setPicking(false)}
            >Cancel</button>
          </div>
        </>
      )}
      {spot && !picking && (
        <>
          <p className="muted small" style={{ marginBottom: 0 }}>
            ✅ Checked in
            {spot.locality && (
              <> near <strong>{spot.locality}</strong>
                {spot.localityKm != null && spot.localityKm > 0.3
                  && <> ({spot.localityKm.toFixed(1)} km away)</>}
              </>
            )}
            {spot.distToLineKm != null && (
              spot.distToLineKm <= 0.05
                ? ' · right on the line'
                : ` · ${(spot.distToLineKm * 1000).toFixed(0)} m from the nearest mapped line`
            )}
            . Location stays on this device.
          </p>
          {spot.distToLineKm != null && spot.distToLineKm > 2 && (
            <p className="muted small">
              That’s a fair way from a mapped railway — the board may stay
              quiet. Move closer to the line or pick a spot on the map.
            </p>
          )}
          <LinesideBoard
            spot={spot}
            corridors={corridors}
            chosen={chosen}
            setChosen={setChosen}
          />
          <div className="row" style={{ marginTop: 10 }}>
            <button
              type="button" className="btn btn-small"
              onClick={checkInGps} disabled={locating}
            >
              {locating ? 'Finding you…' : '📍 Move spot (GPS)'}
            </button>
            <button
              type="button" className="btn btn-small"
              onClick={() => setPicking(true)} disabled={locating}
            >
              🗺️ Move spot (map)
            </button>
            <button
              type="button" className="btn btn-small btn-ghost"
              onClick={() => { setSpot(null); setCorridors(null); }}
            >
              Check out
            </button>
          </div>
        </>
      )}
    </div>
  );
}
