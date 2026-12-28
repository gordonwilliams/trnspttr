// Community freight predictions (prototype, 2026-12-28).
//
// Computed client-side in the Live tab from members' own freight
// sightings (authenticated RLS read), so predictions are always current
// and no nightly job or server secret is needed. Honest by design:
// a pattern needs sightings on at least two different days, confidence
// is labelled from the supporting count, and nothing is invented when
// the data is too sparse — the UI shows an empty state instead.
//
// Times/weekdays are in the viewing member's local timezone (prototype
// simplification; most sightings on a corridor share a timezone).

export interface FreightSighting {
  spotted_at: string;
  latitude: number;
  longitude: number;
  title?: string | null;
  loco?: string | null;
  location_name?: string | null;
  description?: string | null;
}

export type PredictionConfidence = 'low' | 'medium' | 'high';

export interface FreightPrediction {
  id: string;
  kind: 'pattern' | 'sequence';
  lat: number;
  lng: number;
  locationName: string;
  /** Weekday 0=Sun..6=Sat (pattern kind). */
  weekday: number;
  /** Predicted window, minutes since local midnight. */
  windowStartMin: number;
  windowEndMin: number;
  /** Next occurrence window start/end as epoch ms. */
  nextStartMs: number;
  nextEndMs: number;
  /** Supporting sightings (distinct days for patterns). */
  count: number;
  confidence: PredictionConfidence;
  lastSeenMs: number;
  /** Sample loco/title text from supporting sightings. */
  label: string;
  /** Bearing for sequence projections. */
  bearing?: number;
  speedKmh?: number;
}

const DAY_MS = 86400000;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function confidenceFor(count: number): PredictionConfidence {
  return count >= 5 ? 'high' : count >= 3 ? 'medium' : 'low';
}

interface Parsed {
  s: FreightSighting;
  at: number;
  weekday: number;
  mins: number;
  dateKey: string;
}

function parse(sightings: FreightSighting[]): Parsed[] {
  const out: Parsed[] = [];
  for (const s of sightings) {
    const at = Date.parse(s.spotted_at);
    if (!Number.isFinite(at) || !Number.isFinite(s.latitude) || !Number.isFinite(s.longitude)) continue;
    const d = new Date(at);
    out.push({
      s, at,
      weekday: d.getDay(),
      mins: d.getHours() * 60 + d.getMinutes(),
      dateKey: `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`,
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Circular difference in minutes between two times of day. */
function timeDiffMin(a: number, b: number): number {
  const d = Math.abs(a - b) % 1440;
  return Math.min(d, 1440 - d);
}

function nextOccurrence(weekday: number, startMin: number, endMin: number, now: Date):
  { startMs: number; endMs: number } {
  for (let add = 0; add < 8; add++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + add);
    if (d.getDay() !== weekday) continue;
    const startMs = d.getTime() + startMin * 60000;
    const endMs = d.getTime() + endMin * 60000;
    // Keep today's occurrence while its window (+2h grace) is still ahead.
    if (endMs + 2 * 3600000 >= now.getTime()) return { startMs, endMs };
  }
  const d = new Date(now.getTime() + 7 * DAY_MS);
  return { startMs: d.getTime(), endMs: d.getTime() };
}

/**
 * Weekly patterns: freight sightings clustered within ~15 km, same
 * weekday, time of day within ±45 min of the seed sighting, on at
 * least two different days. Greedy: strongest clusters first, each
 * sighting supports one pattern.
 */
export function weeklyPatterns(sightings: FreightSighting[], now = new Date()): FreightPrediction[] {
  const parsed = parse(sightings);
  const used = new Set<Parsed>();
  const predictions: FreightPrediction[] = [];
  for (const seed of parsed) {
    if (used.has(seed)) continue;
    const cluster = parsed.filter((p) =>
      !used.has(p) &&
      p.weekday === seed.weekday &&
      timeDiffMin(p.mins, seed.mins) <= 45 &&
      haversineKm(p.s.latitude, p.s.longitude, seed.s.latitude, seed.s.longitude) <= 15);
    const days = new Set(cluster.map((p) => p.dateKey));
    if (days.size < 2) continue;
    for (const p of cluster) used.add(p);
    const lat = cluster.reduce((a, p) => a + p.s.latitude, 0) / cluster.length;
    const lng = cluster.reduce((a, p) => a + p.s.longitude, 0) / cluster.length;
    const mins = cluster.map((p) => p.mins);
    // Window: observed range padded 15 min each side (min 30 min wide).
    let start = Math.min(...mins) - 15;
    let end = Math.max(...mins) + 15;
    if (end - start < 30) { start -= 15; end += 15; }
    start = Math.max(0, start);
    end = Math.min(1439, end);
    const { startMs, endMs } = nextOccurrence(seed.weekday, start, end, now);
    const named = cluster.find((p) => p.s.location_name?.trim());
    const labelled = cluster.find((p) => p.s.loco?.trim() || p.s.title?.trim());
    predictions.push({
      id: `pattern-${seed.weekday}-${Math.round(start)}-${lat.toFixed(2)}-${lng.toFixed(2)}`,
      kind: 'pattern',
      lat, lng,
      locationName: named?.s.location_name?.trim() || 'Freight sighting spot',
      weekday: seed.weekday,
      windowStartMin: start,
      windowEndMin: end,
      nextStartMs: startMs,
      nextEndMs: endMs,
      count: days.size,
      confidence: confidenceFor(days.size),
      lastSeenMs: Math.max(...cluster.map((p) => p.at)),
      label: (labelled?.s.loco?.trim() || labelled?.s.title?.trim() || 'Freight').slice(0, 60),
    });
  }
  return predictions.sort((a, b) => a.nextStartMs - b.nextStartMs);
}

/** Loco-ish token, e.g. NR84, 8123, G521 — for matching the same train. */
function locoToken(s: FreightSighting): string | null {
  const text = `${s.loco ?? ''} ${s.title ?? ''}`.toUpperCase();
  const m = text.match(/\b[A-Z]{1,3}\d{1,4}\b/) ?? text.match(/\b\d{3,4}\b/);
  return m ? m[0] : null;
}

/**
 * Same-day sequences: the same loco token sighted at two places
 * 20+ km apart within 12 h gives direction + speed; project where it
 * may be now (only while within 3 h of the last sighting).
 */
export function sequenceProjections(sightings: FreightSighting[], now = new Date()): FreightPrediction[] {
  const parsed = parse(sightings);
  const byToken = new Map<string, Parsed[]>();
  for (const p of parsed) {
    const token = locoToken(p.s);
    if (!token) continue;
    byToken.set(token, [...(byToken.get(token) ?? []), p]);
  }
  const out: FreightPrediction[] = [];
  for (const [token, list] of byToken) {
    const sorted = [...list].sort((a, b) => a.at - b.at);
    for (let i = sorted.length - 1; i > 0; i--) {
      const last = sorted[i];
      const ageH = (now.getTime() - last.at) / 3600000;
      if (ageH < 0 || ageH > 3) continue;
      // Find an earlier same-day sighting far enough away to derive motion.
      const prev = [...sorted.slice(0, i)].reverse().find((p) =>
        p.dateKey === last.dateKey &&
        haversineKm(p.s.latitude, p.s.longitude, last.s.latitude, last.s.longitude) >= 20 &&
        (last.at - p.at) / 3600000 >= 0.5 &&
        (last.at - p.at) / 3600000 <= 12);
      if (!prev) continue;
      const distKm = haversineKm(prev.s.latitude, prev.s.longitude, last.s.latitude, last.s.longitude);
      const hours = (last.at - prev.at) / 3600000;
      const speedKmh = distKm / hours;
      if (speedKmh < 15 || speedKmh > 130) continue;
      const bearing = ((Math.atan2(
        (last.s.longitude - prev.s.longitude) * Math.cos((last.s.latitude * Math.PI) / 180),
        last.s.latitude - prev.s.latitude,
      ) * 180) / Math.PI + 360) % 360;
      const aheadKm = speedKmh * ageH;
      const brg = (bearing * Math.PI) / 180;
      const lat = last.s.latitude + (aheadKm * Math.cos(brg)) / 111.32;
      const lng = last.s.longitude +
        (aheadKm * Math.sin(brg)) / (111.32 * Math.cos((last.s.latitude * Math.PI) / 180));
      out.push({
        id: `sequence-${token}-${last.at}`,
        kind: 'sequence',
        lat, lng,
        locationName: last.s.location_name?.trim() || 'Last sighted spot',
        weekday: new Date(last.at).getDay(),
        windowStartMin: last.mins,
        windowEndMin: last.mins,
        nextStartMs: last.at,
        nextEndMs: last.at + 3 * 3600000,
        count: 2,
        confidence: 'low',
        lastSeenMs: last.at,
        label: token,
        bearing,
        speedKmh: Math.round(speedKmh),
      });
      break; // one projection per loco
    }
  }
  return out;
}

export function predictFreight(sightings: FreightSighting[], now = new Date()): FreightPrediction[] {
  return [...sequenceProjections(sightings, now), ...weeklyPatterns(sightings, now)];
}

/** Pin-worthy now: sequence projection, or pattern window within ±2 h. */
export function isActiveNow(p: FreightPrediction, now = new Date()): boolean {
  if (p.kind === 'sequence') return now.getTime() <= p.nextEndMs;
  return now.getTime() >= p.nextStartMs - 2 * 3600000 &&
    now.getTime() <= p.nextEndMs + 2 * 3600000;
}
