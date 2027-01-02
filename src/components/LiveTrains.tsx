import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { trainIconSvg } from '../lib/trainIcon';
import { lineColour, lineTextColour } from '../lib/lineColours';
import { addRailcamMarkers } from '../lib/railcams';
import LinesideCheckin from './LinesideCheckin';
import type { Profile } from '../lib/types';
import { supabase } from '../lib/supabase';
import {
  predictFreight, isActiveNow,
  type FreightPrediction, type FreightSighting,
} from '../lib/freightPredictions';

interface LiveTrain {
  mode: string;
  label: string;
  route: string | null;
  destination: string | null;
  estimated?: boolean;
  lat: number;
  lng: number;
  bearing: number | null;
  speedKmh: number | null;
  distanceKm: number;
  timestamp: number | null;
  atStation?: boolean;
  dwellS?: number;
  freight?: boolean;
  predicted?: boolean;
  detail?: string;
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function compass(bearing: number | null): string {
  if (bearing == null) return '';
  return COMPASS[Math.round(bearing / 45) % 8];
}


// Heritage railways have no live GPS feeds; estimate positions from published
// timetables (public/heritage.json, refreshed weekly) and show those within
// 50 km of the member, additional to the 20 closest live trains.
interface HeritageStation { name: string; lat: number; lng: number }
interface HeritageJourney {
  from: number; to: number; dep: string; arr: string; days: string;
  // Explicit one-off running dates (YYYY-MM-DD, railway-local), e.g. NYE specials.
  dates?: string[]; fromDate?: string; toDate?: string;
  // Dates this regular journey does NOT run (replaced by dated journeys).
  exceptDates?: string[];
}
interface HeritageRailway {
  name: string; state: string; url?: string;
  // Annual closures as MM-DD, e.g. Puffing Billy does not run on Christmas Day.
  closedMonthDays?: string[];
  // One-off closures as YYYY-MM-DD, e.g. a fire-danger day. Never recurs.
  closedDates?: string[];
  stations: HeritageStation[]; journeys: HeritageJourney[];
}
function minutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function dayMatches(days: string, day: number): boolean {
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
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function estimatedHeritage(
  railways: HeritageRailway[], now: Date, pos: { lat: number; lng: number },
  maxKm = 50,
): LiveTrain[] {
  const out: LiveTrain[] = [];
  const TZ: Record<string, string> = {
    VIC: 'Australia/Melbourne', NSW: 'Australia/Sydney', ACT: 'Australia/Sydney',
    QLD: 'Australia/Brisbane', SA: 'Australia/Adelaide', WA: 'Australia/Perth', TAS: 'Australia/Hobart',
    NZ: 'Pacific/Auckland', UK: 'Europe/London',
  };
  for (const r of railways) {
    const parts = new Intl.DateTimeFormat('en-AU', {
      timeZone: TZ[r.state] ?? 'Australia/Sydney', weekday: 'short',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const monthDay = `${get('month')}-${get('day')}`;
    const mins = Number(get('hour')) % 24 * 60 + Number(get('minute')) + Number(get('second')) / 60;
    if (r.closedMonthDays?.includes(monthDay)) continue;
    if (r.closedDates?.includes(`${get('year')}-${monthDay}`)) continue;
    const today = `${get('year')}-${monthDay}`;
    for (const j of r.journeys) {
      if (j.dates && !j.dates.includes(today)) continue;
      if (j.fromDate && today < j.fromDate) continue;
      if (j.toDate && today > j.toDate) continue;
      if (j.exceptDates?.includes(today)) continue;
      if (!dayMatches(j.days, day)) continue;
      const dep = minutes(j.dep);
      const arr = minutes(j.arr);
      if (mins < dep || mins > arr) continue;
      const frac = (mins - dep) / (arr - dep);
      const idx = j.from + frac * (j.to - j.from);
      const a = r.stations[Math.floor(idx)];
      const b = r.stations[Math.min(r.stations.length - 1, Math.ceil(idx))];
      const f = idx - Math.floor(idx);
      const lat = a.lat + (b.lat - a.lat) * f;
      const lng = a.lng + (b.lng - a.lng) * f;
      const distanceKm = Math.round(haversineKm(pos.lat, pos.lng, lat, lng) * 100) / 100;
      if (distanceKm > maxKm) continue;
      const bearing = (Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180) / Math.PI;
      out.push({
        mode: r.name,
        label: r.state === 'NZ' || r.state === 'UK' ? 'Train (estimated)' : 'Heritage train (estimated)',
        route: `${r.state} heritage`,
        destination: r.stations[j.to].name,
        estimated: true,
        lat,
        lng,
        bearing: ((Math.round(bearing) % 360) + 360) % 360,
        speedKmh: null,
        distanceKm,
        timestamp: null,
      });
    }
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}

// Transperth publishes no live feed, so estimate Perth trains from the
// timetable pattern: every 15 minutes each way, 5am-midnight AWST, along
// each line's key stations. Labelled estimated, like heritage.
const WA_LINES: { name: string; mins: number; stations: HeritageStation[] }[] = [
  { name: 'Yanchep Line', mins: 50, stations: [
    { name: 'Elizabeth Quay', lat: -31.9558, lng: 115.8580 }, { name: 'Perth Underground', lat: -31.9517, lng: 115.8586 },
    { name: 'Leederville', lat: -31.9340, lng: 115.8418 }, { name: 'Glendalough', lat: -31.9186, lng: 115.8270 },
    { name: 'Stirling', lat: -31.8936, lng: 115.8078 }, { name: 'Warwick', lat: -31.8458, lng: 115.7967 },
    { name: 'Whitfords', lat: -31.7972, lng: 115.7775 }, { name: 'Joondalup', lat: -31.7447, lng: 115.7664 },
    { name: 'Clarkson', lat: -31.6947, lng: 115.7186 }, { name: 'Butler', lat: -31.6289, lng: 115.7008 },
    { name: 'Yanchep', lat: -31.5472, lng: 115.6336 } ] },
  { name: 'Mandurah Line', mins: 51, stations: [
    { name: 'Elizabeth Quay', lat: -31.9558, lng: 115.8580 }, { name: 'Canning Bridge', lat: -32.0111, lng: 115.8589 },
    { name: 'Murdoch', lat: -32.0667, lng: 115.8517 }, { name: 'Cockburn Central', lat: -32.1253, lng: 115.8536 },
    { name: 'Kwinana', lat: -32.2389, lng: 115.8039 }, { name: 'Wellard', lat: -32.2767, lng: 115.8031 },
    { name: 'Rockingham', lat: -32.2989, lng: 115.7694 }, { name: 'Warnbro', lat: -32.3561, lng: 115.7608 },
    { name: 'Mandurah', lat: -32.5350, lng: 115.7286 } ] },
  { name: 'Fremantle Line', mins: 30, stations: [
    { name: 'Perth', lat: -31.9514, lng: 115.8605 }, { name: 'City West', lat: -31.9467, lng: 115.8433 },
    { name: 'Subiaco', lat: -31.9458, lng: 115.8253 }, { name: 'Claremont', lat: -31.9811, lng: 115.7822 },
    { name: 'Cottesloe', lat: -32.0011, lng: 115.7589 }, { name: 'Fremantle', lat: -32.0556, lng: 115.7503 } ] },
  { name: 'Midland Line', mins: 26, stations: [
    { name: 'Perth', lat: -31.9514, lng: 115.8605 }, { name: 'East Perth', lat: -31.9428, lng: 115.8803 },
    { name: 'Maylands', lat: -31.9311, lng: 115.8872 }, { name: 'Bayswater', lat: -31.9181, lng: 115.9122 },
    { name: 'Bassendean', lat: -31.9047, lng: 115.9453 }, { name: 'Guildford', lat: -31.8997, lng: 115.9669 },
    { name: 'Midland', lat: -31.8897, lng: 116.0039 } ] },
  { name: 'Armadale Line', mins: 46, stations: [
    { name: 'Perth', lat: -31.9514, lng: 115.8605 }, { name: 'Burswood', lat: -31.9625, lng: 115.8903 },
    { name: 'Victoria Park', lat: -31.9739, lng: 115.8939 }, { name: 'Cannington', lat: -32.0139, lng: 115.9353 },
    { name: 'Maddington', lat: -32.0558, lng: 115.9919 }, { name: 'Gosnells', lat: -32.0839, lng: 116.0108 },
    { name: 'Kelmscott', lat: -32.1167, lng: 116.0169 }, { name: 'Armadale', lat: -32.1539, lng: 116.0153 },
    { name: 'Byford', lat: -32.2239, lng: 116.0089 } ] },
  { name: 'Airport Line', mins: 18, stations: [
    { name: 'Claremont', lat: -31.9811, lng: 115.7822 }, { name: 'Perth', lat: -31.9514, lng: 115.8605 },
    { name: 'Bayswater', lat: -31.9181, lng: 115.9122 }, { name: 'Redcliffe', lat: -31.9389, lng: 115.9436 },
    { name: 'Airport Central', lat: -31.9447, lng: 115.9639 }, { name: 'High Wycombe', lat: -31.9361, lng: 116.0003 } ] },
  { name: 'Ellenbrook Line', mins: 31, stations: [
    { name: 'Perth', lat: -31.9514, lng: 115.8605 }, { name: 'Bayswater', lat: -31.9181, lng: 115.9122 },
    { name: 'Morley', lat: -31.8947, lng: 115.9139 }, { name: 'Noranda', lat: -31.8697, lng: 115.9108 },
    { name: 'Ballajura', lat: -31.8458, lng: 115.9053 }, { name: 'Whiteman Park', lat: -31.8308, lng: 115.9397 },
    { name: 'Ellenbrook', lat: -31.7808, lng: 115.9639 } ] },
];
function estimatedWA(now: Date, pos: { lat: number; lng: number }, includeAll: boolean): LiveTrain[] {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Perth', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
  const mins = (get('hour') % 24) * 60 + get('minute') + get('second') / 60;
  if (mins < 300 || mins > 1440) return [];
  const out: LiveTrain[] = [];
  for (const line of WA_LINES) {
    for (const dir of [1, -1]) {
      for (let dep = 300; dep <= 1440; dep += 15) {
        const elapsed = mins - dep;
        if (elapsed < 0 || elapsed > line.mins) continue;
        const frac = dir === 1 ? elapsed / line.mins : 1 - elapsed / line.mins;
        const idx = frac * (line.stations.length - 1);
        const a = line.stations[Math.floor(idx)];
        const b = line.stations[Math.min(line.stations.length - 1, Math.ceil(idx))];
        const f = idx - Math.floor(idx);
        const lat = a.lat + (b.lat - a.lat) * f;
        const lng = a.lng + (b.lng - a.lng) * f;
        const distanceKm = Math.round(haversineKm(pos.lat, pos.lng, lat, lng) * 100) / 100;
        if (!includeAll && distanceKm > 50) continue;
        const bearing = (Math.atan2((b.lng - a.lng) * dir, (b.lat - a.lat) * dir) * 180) / Math.PI;
        out.push({
          mode: 'Transperth (estimated)', label: 'Transperth train (estimated)', route: line.name,
          destination: dir === 1 ? line.stations[line.stations.length - 1].name : line.stations[0].name,
          estimated: true, lat, lng,
          bearing: ((Math.round(bearing) % 360) + 360) % 360,
          speedKmh: null, distanceKm, timestamp: null,
        });
      }
    }
  }
  return out.sort((a, b) => a.distanceKm - b.distanceKm);
}


// Freight paths from the ARTC Master Train Plan (public working
// timetable): booked paths, not live GPS. Opt-in via Choose lines only,
// never in Closest 20. Data: public/freight-<corridor>.json, built by
// scripts/build-freight-paths.py (Melbourne–Adelaide) and
// scripts/build-freight-sydney-melbourne.py. Stop times are minutes
// since midnight local time on the path's start day (may exceed 1440).
export const FREIGHT_CORRIDORS = [
  { label: 'Melbourne–Adelaide', file: '/freight-melbourne-adelaide.json', group: 'ARTC paths' },
  { label: 'Sydney–Melbourne', file: '/freight-sydney-melbourne.json', group: 'ARTC paths' },
  // National freight (2026-12-29, Gordon: "All of them — go national
  // freight"): remaining ARTC MTP corridors, same 15 Nov 2026 edition.
  // Honest extents: Sydney–Brisbane modelled Islington Junction–Acacia
  // Ridge/Bromelton; Adelaide–Kalgoorlie ends Parkeston (Perth section
  // is WA network, not in MTP); Broken Hill modelled Cootamundra
  // West–Crystal Brook; Maroona–Portland section is blank in the MTP
  // (seasonal grain runs as-required) so it has a line but 0 paths.
  { label: 'Sydney–Brisbane', file: '/freight-sydney-brisbane.json', group: 'ARTC paths' },
  { label: 'Adelaide–Kalgoorlie (for Perth)', file: '/freight-adelaide-kalgoorlie.json', group: 'ARTC paths' },
  { label: 'Sydney–Adelaide via Broken Hill', file: '/freight-broken-hill.json', group: 'ARTC paths' },
  { label: 'Hunter Valley (Kooragang–Gulgong–Parkes)', file: '/freight-hunter-valley.json', group: 'ARTC paths' },
  { label: 'Hunter Valley (Muswellbrook–Moree)', file: '/freight-hunter-moree.json', group: 'ARTC paths' },
  { label: 'Maroona–Portland', file: '/freight-maroona-portland.json', group: 'ARTC paths' },
  // Vic freight from the 2016 V/Line Central Eastbound schedules
  // (Gordon's PDF, effective 4 July 2016). Clearly labelled 2016 —
  // times may have changed; his lineside observations suggest the
  // Pakenham timing of the Maryvale paper train is still similar.
  // Pakenham<->Maryvale paper mill times are estimated from
  // distance/speed (~96 km, ~110 min), labelled in the UI/data.
  { label: 'Melbourne–Gippsland (Maryvale paper train, 2016)', file: '/freight-vic-gippsland-2016.json', group: 'Vic freight (2016 timetable)' },
  { label: 'Craigieburn–Brooklyn Hanson (2016)', file: '/freight-vic-brooklyn-2016.json', group: 'Vic freight (2016 timetable)' },
  { label: 'Craigieburn–Melbourne Port (2016)', file: '/freight-vic-port-2016.json', group: 'Vic freight (2016 timetable)' },
  // Central Westbound + North Western Down (same 2016 edition, added
  // 2026-12-29): return workings join the three corridors above;
  // these four are the extra distinct routes.
  { label: 'Melbourne–Sunbury (2016)', file: '/freight-vic-sunbury-2016.json', group: 'Vic freight (2016 timetable)' },
  { label: 'Melbourne–Werribee (2016)', file: '/freight-vic-werribee-2016.json', group: 'Vic freight (2016 timetable)' },
  { label: 'Westall–Craigieburn (2016)', file: '/freight-vic-westall-craigieburn-2016.json', group: 'Vic freight (2016 timetable)' },
  { label: 'Melbourne–Merbein (Mildura line, 2016)', file: '/freight-vic-merbein-2016.json', group: 'Vic freight (2016 timetable)' },
];
export const freightKey = (label: string) => {
  const group = FREIGHT_CORRIDORS.find((c) => c.label === label)?.group ?? 'ARTC paths';
  return `Freight (timetable estimate)|${group}|${label}`;
};
// Community-predicted freight (prototype): patterns mined client-side
// from members' freight sightings. Opt-in only, never in Closest 20.
export const PREDICTED_KEY =
  'Freight (timetable estimate)|Community predictions|🔮 Predicted freight (community)';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
}
function predictedTrain(
  pred: FreightPrediction, pos: { lat: number; lng: number },
): LiveTrain {
  const when = pred.kind === 'sequence'
    ? `Projected from sightings today — last seen ${new Date(pred.lastSeenMs).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })} near ${escapeHtml(pred.locationName)}`
    : `${WEEKDAYS[pred.weekday]}s about ${fmtMins(pred.windowStartMin)}–${fmtMins(pred.windowEndMin)} near ${escapeHtml(pred.locationName)}`;
  return {
    mode: 'Predicted freight (community)',
    label: `🔮 ${pred.label}`,
    route: 'Predicted freight (community)',
    destination: pred.locationName,
    estimated: true,
    predicted: true,
    detail: `${when}<br/>Based on ${pred.count} member freight sighting${pred.count === 1 ? '' : 's'} · ${pred.confidence} confidence` +
      `<br/>Community-predicted from sighting patterns — not official, and the train may run early, late or not at all.`,
    lat: pred.lat,
    lng: pred.lng,
    bearing: pred.bearing != null ? Math.round(pred.bearing) : null,
    speedKmh: pred.speedKmh ?? null,
    distanceKm: Math.round(haversineKm(pos.lat, pos.lng, pred.lat, pred.lng) * 100) / 100,
    timestamp: null,
  };
}
interface FreightPath {
  no: string; day: number; operator: string; commodity: string;
  lengthM: number | null; from: string; to: string;
  stops: [string, number][];
}
interface FreightData {
  source: string;
  points: Record<string, [number, number]>;
  paths: FreightPath[];
  // Actual rail line (Tottenham→Keswick polyline from OpenStreetMap
  // geometry, scripts/build-freight-line.py) and each timing point's
  // arc-length km along it. Pins interpolate ALONG the line, not in a
  // straight line between distant timing points.
  line?: [number, number][];
  pointKm?: Record<string, number>;
  lineKm?: number;
}
// Cumulative km along the corridor line, cached per data object.
const freightCumCache = new WeakMap<FreightData, number[]>();
function freightPositionAtKm(
  data: FreightData, km: number,
): { lat: number; lng: number; bearing: number } | null {
  const line = data.line;
  if (!line || line.length < 2) return null;
  let cum = freightCumCache.get(data);
  if (!cum) {
    cum = [0];
    for (let i = 1; i < line.length; i++) {
      cum.push(cum[i - 1] + haversineKm(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]));
    }
    freightCumCache.set(data, cum);
  }
  const target = Math.max(0, Math.min(cum[cum.length - 1], km));
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= target) lo = mid; else hi = mid;
  }
  const segKm = cum[lo + 1] - cum[lo];
  const f = segKm > 0 ? (target - cum[lo]) / segKm : 0;
  const a = line[lo];
  const b = line[lo + 1];
  return {
    lat: a[0] + (b[0] - a[0]) * f,
    lng: a[1] + (b[1] - a[1]) * f,
    bearing: (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI,
  };
}
function vicNow(now: Date): { day: number; mins: number } {
  const parts = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Melbourne', weekday: 'short',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return {
    day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday')),
    mins: (Number(get('hour')) % 24) * 60 + Number(get('minute')) + Number(get('second')) / 60,
  };
}
// One-off fire warning (Tue 29 Dec 2026): freight through catastrophic
// fire districts cancelled; Melbourne–Adelaide runs through the Wimmera
// and SA Murraylands. Warn, don't hide — evening paths after the cool
// change might still run. Date-checked in Melbourne time, auto-expires.
const FREIGHT_FIRE_WARNING =
  '⚠️ Freight through catastrophic fire districts is cancelled today — ' +
  'this booked path is unlikely to be running. Don’t go lineside for it.';
function freightFireWarning(corridor: string, now: Date): boolean {
  if (corridor !== 'Melbourne–Adelaide') return false;
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Australia/Melbourne',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
  return date === '2026-12-29';
}
function fmtMins(mins: number): string {
  const m = ((Math.round(mins) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
function estimatedFreight(
  data: FreightData, now: Date, pos: { lat: number; lng: number },
  corridor: string,
): LiveTrain[] {
  const { day, mins } = vicNow(now);
  const out: LiveTrain[] = [];
  for (const path of data.paths) {
    // A path may have started today or up to three days ago
    // (overnight runs; Adelaide–Kalgoorlie takes ~2–3 days).
    for (const startOffset of [0, -1, -2, -3]) {
      if (path.day !== ((day + startOffset) % 7 + 7) % 7) continue;
      const t = mins - startOffset * 1440;
      const stops = path.stops;
      if (t < stops[0][1] || t > stops[stops.length - 1][1]) continue;
      let i = 0;
      while (i < stops.length - 2 && stops[i + 1][1] < t) i++;
      const [aName, aMins] = stops[i];
      const [bName, bMins] = stops[i + 1];
      const a = data.points[aName];
      const b = data.points[bName];
      if (!a || !b) continue;
      const frac = bMins > aMins ? (t - aMins) / (bMins - aMins) : 0;
      // Interpolate along the actual rail line by arc length; straight
      // lines between timing points (Gheringhap→Maroona is 160 km) cut
      // across country kilometres from the track.
      const aKm = data.pointKm?.[aName];
      const bKm = data.pointKm?.[bName];
      const onLine = aKm != null && bKm != null
        ? freightPositionAtKm(data, aKm + (bKm - aKm) * frac)
        : null;
      const lat = onLine ? onLine.lat : a[0] + (b[0] - a[0]) * frac;
      const lng = onLine ? onLine.lng : a[1] + (b[1] - a[1]) * frac;
      const bearing = onLine
        ? onLine.bearing + (bKm != null && aKm != null && bKm < aKm ? 180 : 0)
        : (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      const speedKmh = bMins > aMins
        ? Math.round((aKm != null && bKm != null
          ? Math.abs(bKm - aKm)
          : haversineKm(a[0], a[1], b[0], b[1])) / ((bMins - aMins) / 60))
        : null;
      out.push({
        mode: 'Freight (estimated)',
        label: path.no,
        route: corridor,
        destination: path.to,
        estimated: true,
        freight: true,
        detail: `${path.operator} · ${path.commodity}` +
          (path.lengthM ? ` · ${path.lengthM.toLocaleString()} m` : '') +
          `<br/>${path.from} → ${path.to}` +
          `<br/>Next: ${bName} booked ${fmtMins(bMins)}` +
          `<br/>Timetable estimate — freight may run early, late or not at all.` +
          (freightFireWarning(corridor, now)
            ? `<br/><strong>${FREIGHT_FIRE_WARNING}</strong>` : '') +
          `<br/>Paths: ${data.source}`,
        lat, lng,
        bearing: ((Math.round(bearing) % 360) + 360) % 360,
        speedKmh,
        distanceKm: Math.round(haversineKm(pos.lat, pos.lng, lat, lng) * 100) / 100,
        timestamp: null,
      });
    }
  }
  return out.sort((x, y) => x.distanceKm - y.distanceKm);
}
function upcomingFreight(data: FreightData, now: Date): string[] {
  const { day, mins } = vicNow(now);
  return data.paths
    .filter((p) => p.day === day && p.stops[0][1] > mins)
    .sort((a, b) => a.stops[0][1] - b.stops[0][1])
    .slice(0, 5)
    .map((p) => `${p.no} ${p.operator} ${p.commodity.toLowerCase()} — departs ${p.from} ${fmtMins(p.stops[0][1])} for ${p.to}`);
}

// Snap train pins onto the actual railway lines from OpenStreetMap, so they
// sit on the track rather than beside it. Bundled geometry + station points
// cover every capital city and the main regional corridors; whichever
// regions the shown trains are in get loaded (and cached), so interstate
// trains selected in the filter tree snap and pause at stations exactly
// like local ones.
type RailSegment = [number, number, number, number]; // lat1,lng1,lat2,lng2
const railCache = new Map<string, RailSegment[]>();
// Coloured route lines per region: colour -> offset segments, built from
// OpenStreetMap route relations by scripts/build-route-colours.py.
type RouteColours = Record<string, RailSegment[]>;
const routeCache = new Map<string, RouteColours>();
async function loadRoutes(name: string): Promise<RouteColours> {
  const cached = routeCache.get(name);
  if (cached) return cached;
  try {
    const res = await fetch(`/rail/${name}-routes.json`);
    if (!res.ok) throw new Error('routes');
    const data = (await res.json()) as { colours: RouteColours };
    routeCache.set(name, data.colours);
    return data.colours;
  } catch {
    routeCache.set(name, {});
    return {};
  }
}
const stationCache = new Map<string, [number, number][]>();
const mergedCache = new Map<string, RailSegment[]>();
// [name, south, west, north, east] — boxes match the bundled geometry files.
const RAIL_REGIONS: [string, number, number, number, number][] = [
  ['melbourne', -38.6, 144.4, -37.4, 145.6], ['sydney', -34.2, 150.6, -33.4, 151.4],
  ['brisbane', -28.0, 152.7, -27.0, 153.4], ['perth', -32.7, 115.6, -31.4, 116.2],
  ['adelaide', -35.3, 138.4, -34.6, 138.8], ['canberra', -35.5, 149.0, -35.1, 149.3],
  ['goldcoast', -28.3, 153.3, -27.7, 153.6], ['newcastle', -33.1, 151.5, -32.7, 151.9],
  ['hobart', -43.0, 147.2, -42.7, 147.5], ['darwin', -12.6, 130.8, -12.3, 131.1],
  ['wollongong', -34.90, 150.55, -34.10, 151.05],
  ['bluemountains', -33.85, 150.05, -33.35, 150.65],
  ['centralcoast', -33.55, 151.15, -32.85, 151.65],
  ['southernhighlands', -35.35, 149.05, -34.25, 150.45],
  ['hunter', -32.75, 150.85, -31.95, 151.85],
  ['sunshinecoast', -27.15, 152.85, -26.15, 153.15],
  ['ipswichwest', -27.75, 152.35, -27.45, 152.75],
  ['geelong', -38.35, 144.20, -37.95, 144.65],
  ['gippsland', -38.35, 145.45, -37.75, 147.75],
  ['ballarat', -37.85, 142.85, -37.15, 144.45],
  ['bendigo', -37.05, 143.45, -35.25, 144.85],
  ['seymour', -37.45, 144.95, -35.95, 147.00],
  ['warnambool', -38.45, 142.35, -38.05, 144.35],
  ['bunbury', -33.45, 115.55, -32.45, 115.95],
  // Long-distance corridors (2026-12-28): NSW North Coast Maitland–Brisbane
  // and Queensland North Coast Gympie–Cairns, split so a phone only
  // downloads the stretch being shown.
  ['northcoast1', -32.85, 151.30, -31.30, 152.95],
  ['northcoast2', -31.45, 152.55, -29.95, 153.25],
  ['northcoast3', -30.10, 152.75, -28.55, 153.15],
  ['northcoast4', -28.65, 152.85, -27.45, 153.15],
  ['qldnorth1', -26.35, 152.15, -24.35, 153.00],
  ['qldnorth2', -24.95, 150.25, -22.75, 152.55],
  ['qldnorth3', -23.55, 148.35, -20.95, 150.75],
  ['qldnorth4', -20.65, 146.55, -18.75, 148.75],
  ['qldnorth5', -19.45, 145.65, -16.75, 146.95],
  // Melbourne–Adelaide freight corridor (2026-12-28). gheringhap fills
  // the Gheringhap–Maroona gap and savic reaches south to Bordertown;
  // the original boxes left freight pins there with nothing to snap to.
  ['westvic', -37.55, 141.05, -36.15, 143.05],
  ['gheringhap', -38.20, 142.70, -37.30, 144.35],
  ['savic', -36.55, 138.55, -34.85, 141.05],
  // Sydney–Melbourne freight corridor (2026-12-28): Albury–Wagga–Junee,
  // Junee–Cootamundra–Harden–Yass–Goulburn, Mittagong–Macarthur–Glenfield.
  // seymour covers Tottenham–Albury, southernhighlands Goulburn–Mittagong.
  ['riverina1', -36.25, 146.80, -34.75, 147.95],
  ['riverina2', -35.15, 147.45, -34.35, 149.85],
  ['macarthur', -34.55, 150.30, -33.85, 151.00],
  // National freight corridors (2026-12-29): Hunter west/Moree,
  // Portland, SA north/Nullarbor, Broken Hill line geometry.
  ['hunterwest1', -32.65, 149.4, -32.05, 151.05],
  ['hunterwest2', -32.55, 148.05, -31.6, 149.75],
  ['hunterwest3', -33.35, 147.95, -32.05, 148.55],
  ['moree1', -32.4, 150.45, -31.2, 151.05],
  ['moree2', -31.5, 149.6, -30.15, 150.85],
  ['moree3', -30.5, 149.55, -29.3, 150.05],
  ['narromine1', -32.32, 148.14, -32.18, 148.32],
  ['portland1', -38.05, 141.75, -37.3, 142.95],
  ['portland2', -38.45, 141.4, -37.8, 142.1],
  ['sa-north1', -35.0, 138.0, -33.55, 138.8],
  ['sa-north2', -33.55, 137.45, -32.25, 138.45],
  ['sa-north3', -32.65, 136.3, -30.95, 137.85],
  ['sa-north4', -31.35, 134.15, -30.55, 136.55],
  ['nullarbor1', -31.1, 132.3, -30.35, 134.85],
  ['nullarbor2', -31.1, 130.15, -30.35, 132.6],
  ['nullarbor3', -31.25, 127.85, -30.4, 130.65],
  ['nullarbor4', -31.35, 126.05, -30.55, 128.35],
  ['nullarbor5', -31.25, 123.4, -30.5, 126.55],
  ['nullarbor6', -31.05, 121.15, -30.45, 123.65],
  ['brokenhill1', -34.85, 147.6, -32.95, 148.4],
  ['brokenhill2', -33.5, 146.15, -32.8, 148.4],
  ['brokenhill3', -33.3, 144.0, -32.55, 146.45],
  ['brokenhill4', -33.0, 142.15, -32.3, 144.25],
  ['brokenhill5', -32.6, 140.3, -31.65, 142.65],
  ['brokenhill6', -33.25, 138.55, -31.95, 141.1],
  ['brokenhill7', -33.6, 137.95, -32.75, 138.95],
];
function regionsAt(lat: number, lng: number): string[] {
  return RAIL_REGIONS
    .filter(([, s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e)
    .map(([name]) => name);
}
// NZ + UK coloured route lines only (no bundled snap geometry/stations
// there yet, so these stay out of RAIL_REGIONS). Boxes match
// scripts/build-route-colours-uknz.py.
const ROUTE_ONLY_REGIONS: [string, number, number, number, number][] = [
  ['nz-auckland', -37.85, 174.35, -36.55, 175.35],
  ['nz-wellington', -41.65, 174.65, -40.55, 175.70],
  ['nz-christchurch', -43.80, 172.25, -43.30, 172.90],
  ['nz-dunedin', -46.00, 170.30, -45.60, 170.80],
  ['uk-london-west-north', 51.48, -0.65, 51.75, -0.05],
  ['uk-london-west-south', 51.25, -0.65, 51.55, -0.05],
  ['uk-london-east', 51.25, -0.15, 51.75, 0.35],
  ['uk-southeast', 50.65, -1.85, 51.30, 1.45],
  ['uk-southwest', 49.95, -5.75, 51.75, -1.80],
  ['uk-eastanglia', 51.70, -0.70, 52.95, 1.80],
  ['uk-midlands-west-north', 52.60, -2.80, 53.35, -1.45],
  ['uk-midlands-west-south', 51.95, -2.80, 52.70, -1.45],
  ['uk-midlands-east', 51.95, -1.55, 53.35, -0.10],
  ['uk-northwest-southwest', 53.10, -3.30, 53.95, -2.55],
  ['uk-northwest-southeast', 53.10, -2.65, 53.95, -1.95],
  ['uk-northwest-north', 53.85, -3.30, 54.95, -1.95],
  ['uk-yorkshire', 53.35, -2.20, 54.55, -0.90],
  ['uk-northeast', 54.45, -2.20, 55.85, -0.90],
  ['uk-wales', 51.35, -5.35, 53.45, -2.65],
  ['uk-scotland-central-west', 54.95, -5.15, 56.75, -3.75],
  ['uk-scotland-central-east', 54.95, -3.85, 56.75, -2.40],
  ['uk-scotland-north', 56.55, -6.05, 58.75, -1.95],
];
function routeRegionsAt(lat: number, lng: number): string[] {
  return [...regionsAt(lat, lng), ...ROUTE_ONLY_REGIONS
    .filter(([, s, w, n, e]) => lat >= s && lat <= n && lng >= w && lng <= e)
    .map(([name]) => name)];
}
export function stationsNear(lat: number, lng: number): [number, number][] {
  const out: [number, number][] = [];
  for (const name of regionsAt(lat, lng)) {
    const stations = stationCache.get(name);
    if (stations) out.push(...stations);
  }
  return out;
}
async function loadRegion(name: string): Promise<void> {
  if (railCache.has(name)) return;
  const res = await fetch(`/rail/${name}.json`);
  if (!res.ok) throw new Error('rail segments');
  const data = (await res.json()) as { segments: RailSegment[] };
  railCache.set(name, data.segments);
  try {
    const sRes = await fetch(`/rail/${name}-stations.json`);
    if (sRes.ok) {
      const sData = (await sRes.json()) as { stations: [number, number][] };
      stationCache.set(name, sData.stations);
    }
  } catch { /* stations optional */ }
}
// Load geometry for every region the given points fall in, then return the
// merged segments (cached per region set so the snap index is reused).
async function railSegmentsFor(points: { lat: number; lng: number }[]): Promise<RailSegment[]> {
  const needed = new Set<string>();
  for (const pt of points) for (const name of regionsAt(pt.lat, pt.lng)) needed.add(name);
  await Promise.allSettled([...needed].map((name) =>
    Promise.race([
      loadRegion(name),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 12000)),
    ]),
  ));
  const loaded = [...needed].filter((name) => railCache.has(name)).sort();
  const key = loaded.join(',');
  let merged = mergedCache.get(key);
  if (!merged) {
    merged = loaded.flatMap((name) => railCache.get(name)!);
    mergedCache.set(key, merged);
  }
  return merged;
}
// Spatial grid so snapping 100 pins every animation frame stays cheap
// even with several cities' geometry loaded.
interface RailIndex { grid: Map<string, number[]>; stamp: Int32Array; query: number }
const railIndexCache = new WeakMap<RailSegment[], RailIndex>();
function railIndex(segs: RailSegment[]): RailIndex {
  let index = railIndexCache.get(segs);
  if (index) return index;
  const grid = new Map<string, number[]>();
  const CELL = 0.02;
  segs.forEach(([lat1, lng1, lat2, lng2], i) => {
    const steps = Math.min(24, Math.max(1,
      Math.ceil(Math.max(Math.abs(lat2 - lat1), Math.abs(lng2 - lng1)) / 0.01)));
    let lastKey = '';
    for (let s = 0; s <= steps; s++) {
      const lat = lat1 + ((lat2 - lat1) * s) / steps;
      const lng = lng1 + ((lng2 - lng1) * s) / steps;
      const key = `${Math.floor(lat / CELL)},${Math.floor(lng / CELL)}`;
      if (key === lastKey) continue;
      lastKey = key;
      const cell = grid.get(key);
      if (cell) cell.push(i); else grid.set(key, [i]);
    }
  });
  index = { grid, stamp: new Int32Array(segs.length), query: 0 };
  railIndexCache.set(segs, index);
  return index;
}
function snapToRail(trains: LiveTrain[], segs: RailSegment[]): LiveTrain[] {
  if (!segs.length) return trains;
  const index = railIndex(segs);
  const CELL = 0.02;
  return trains.map((t) => {
    let best: { lat: number; lng: number; dist: number; bearing: number } | null = null;
    const kx = 111320 * Math.cos((t.lat * Math.PI) / 180);
    index.query += 1;
    const q = index.query;
    const ci = Math.floor(t.lat / CELL);
    const cj = Math.floor(t.lng / CELL);
    for (let di = -1; di <= 1; di++) {
      for (let dj = -1; dj <= 1; dj++) {
        const cell = index.grid.get(`${ci + di},${cj + dj}`);
        if (!cell) continue;
        for (const i of cell) {
          if (index.stamp[i] === q) continue;
          index.stamp[i] = q;
          const [lat1, lng1, lat2, lng2] = segs[i];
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
      }
    }
    return best ? { ...t, lat: best.lat, lng: best.lng, bearing: best.bearing } : t;
  });
}

// ---- state > service > line filter tree ----
interface LineSummary { state: string; mode: string; line: string; count: number }
const SERVICE_ORDER = ['Metro', 'V/Line', 'Sydney Trains', 'NSW TrainLink', 'Sydney Metro',
  'Queensland Rail', 'Adelaide Metro', 'Transperth', 'Canberra Light Rail', 'Auckland Transport', 'Metlink', 'ARTC paths', 'Vic freight (2016 timetable)', 'Community predictions',
  'Victoria', 'New South Wales', 'Queensland', 'South Australia', 'Western Australia', 'Tasmania', 'New Zealand'];
const STATE_FULL: Record<string, string> = {
  VIC: 'Victoria', NSW: 'New South Wales', QLD: 'Queensland', SA: 'South Australia',
  WA: 'Western Australia', TAS: 'Tasmania', ACT: 'ACT', NZ: 'New Zealand', UK: 'United Kingdom',
};
// Full selection key for an estimated train, matching its tree row.
function estimatedKey(t: LiveTrain): string {
  if (t.predicted) return PREDICTED_KEY;
  if (t.freight) return freightKey(t.route ?? '');
  if (t.mode === 'Transperth (estimated)') {
    return `Western Australia (estimated)|Transperth|${t.route}`;
  }
  const code = (t.route ?? '').replace(/ heritage$/, '');
  return `Heritage (scheduled)|${STATE_FULL[code] ?? code}|${t.mode}`;
}
interface TreeLine { key: string; label: string; count: number }
interface TreeService { name: string; lines: TreeLine[] }
interface TreeState { name: string; services: TreeService[] }
interface TreeCountry { name: string; states: TreeState[] }
const AU_COUNTRY = '🇦🇺 Australia';
const NZ_COUNTRY = '🇳🇿 New Zealand';
const UK_COUNTRY = '🇬🇧 United Kingdom';
// UK operator -> tree region group.
const UK_GROUPS: Record<string, string> = {
  'London Underground': 'London TfL', 'Elizabeth line': 'London TfL',
  'London Overground': 'London TfL',
  Southeastern: 'London & South East', Southern: 'London & South East',
  'South Western Railway': 'London & South East', Thameslink: 'London & South East',
  'Great Northern': 'London & South East', c2c: 'London & South East',
  'Chiltern Railways': 'London & South East', 'Greater Anglia': 'London & South East',
  'Gatwick Express': 'London & South East', 'Heathrow Express': 'London & South East',
  'Island Line': 'London & South East',
  'Avanti West Coast': 'Intercity', LNER: 'Intercity', 'Great Western Railway': 'Intercity',
  CrossCountry: 'Intercity', 'East Midlands Railway': 'Intercity', Eurostar: 'Intercity',
  'TransPennine Express': 'Intercity', 'Grand Central': 'Intercity',
  'Hull Trains': 'Intercity', Lumo: 'Intercity', 'Caledonian Sleeper': 'Intercity',
  Northern: 'Regional England', Merseyrail: 'Regional England',
  'West Midlands Railway': 'Regional England', 'London Northwestern Railway': 'Regional England',
  ScotRail: 'Scotland', 'Transport for Wales': 'Wales',
};

export default function LiveTrains({ profile, onWatchRailcam }: { profile: Profile; onWatchRailcam?: (channelId: string) => void }) {
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [trains, setTrains] = useState<LiveTrain[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<'closest' | 'lines'>(() => {
    try { return localStorage.getItem('trnspttr-live-mode') === 'lines' ? 'lines' : 'closest'; }
    catch { return 'closest'; }
  });
  const [selectedLines, setSelectedLines] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem('trnspttr-live-lines') || '[]') as string[]); }
    catch { return new Set(); }
  });
  const [summary, setSummary] = useState<LineSummary[]>([]);
  const [estimatedCounts, setEstimatedCounts] = useState<Record<string, number>>({});
  const [heritageList, setHeritageList] = useState<{ name: string; state: string }[]>([]);
  const [freightUpcoming, setFreightUpcoming] =
    useState<Record<string, string[]>>({});
  const [freightLines, setFreightLines] =
    useState<Record<string, [number, number][]>>({});
  const [predictions, setPredictions] = useState<FreightPrediction[]>([]);
  const [freightSightingCount, setFreightSightingCount] = useState<number | null>(null);
  const freightSightingsRef = useRef<{ at: number; rows: FreightSighting[] } | null>(null);
  // Freight corridor data is static per deploy and now national (several
  // MB with polylines) — fetch each corridor once, not every 20 s refresh.
  const freightDataRef = useRef(new Map<string, FreightData>());
  const [matchedTotal, setMatchedTotal] = useState<number | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [showRoutes, setShowRoutes] = useState(() => {
    try { return localStorage.getItem('trnspttr-live-routes') !== 'off'; }
    catch { return true; }
  });
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    // Start with the branches containing ticked lines open.
    const open = new Set<string>([AU_COUNTRY, NZ_COUNTRY, UK_COUNTRY]);
    try {
      for (const key of JSON.parse(localStorage.getItem('trnspttr-live-lines') || '[]') as string[]) {
        const [state, service] = key.split('|');
        // Country-prefixed expand keys; open both variants so ticked
        // branches start open whichever country they belong to.
        for (const country of [AU_COUNTRY, NZ_COUNTRY, UK_COUNTRY]) {
          open.add(`${country}|${state}`);
          open.add(`${country}|${state}|${service}`);
          open.add(`${country}|Auckland|${service}`);
          open.add(`${country}|Wellington|${service}`);
          open.add(`${country}|Estimated (scheduled)|${service}`);
        }
      }
    } catch { /* ignore */ }
    return open;
  });

  useEffect(() => {
    try {
      localStorage.setItem('trnspttr-live-mode', filterMode);
      localStorage.setItem('trnspttr-live-lines', JSON.stringify([...selectedLines]));
    } catch { /* ignore */ }
  }, [filterMode, selectedLines]);

  const toggleLines = useCallback((keys: string[], checked: boolean) => {
    setSelectedLines((prev) => {
      const next = new Set(prev);
      for (const k of keys) { if (checked) next.add(k); else next.delete(k); }
      return next;
    });
    if (checked) setFilterMode('lines');
  }, []);
  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const routesRef = useRef<L.LayerGroup | null>(null);
  const freightRef = useRef<L.LayerGroup | null>(null);
  const routeKeyRef = useRef('');
  const fittedRef = useRef(false);
  // When the line selection changes, reframe the map once to include
  // every shown train on the selected lines (e.g. ticking a UK operator
  // from Australia flies the map to Britain). Only on selection change —
  // the 20s refresh never fights the member's own pan/zoom.
  const pendingFitRef = useRef<string | null>(null);
  useEffect(() => {
    pendingFitRef.current = filterMode === 'lines'
      ? [...selectedLines].sort().join(',')
      : null;
  }, [filterMode, selectedLines]);
  const trainMarkersRef = useRef(new Map<string, {
    marker: L.Marker; lat: number; lng: number;
    stopUntil?: number; stopLat?: number; stopLng?: number;
  }>());
  const railSegsRef = useRef<RailSegment[]>([]);
  const dwellRef = useRef(new Map<string, { lat: number; lng: number; since: number | null }>());
  const prevPosRef = useRef(new Map<string, { lat: number; lng: number; at: number; speed: number | null }>(
    (() => { try { return JSON.parse(localStorage.getItem('trnspttr-prev-pos') || '[]'); } catch { return []; } })(),
  ));

  const locate = useCallback(() => {
    if (!navigator.geolocation) {
      setError('This browser does not support GPS location.');
      return;
    }
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (p) => setPos({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => {
        setLoading(false);
        setError('Could not get your GPS location. Allow location access and try again.');
      },
      { timeout: 15000, enableHighAccuracy: true },
    );
  }, []);

  useEffect(() => { locate(); }, [locate]);

  // Keep the screen awake while watching the live map (Wake Lock API;
  // re-acquired when the tab becomes visible again, released on leaving).
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (nav.wakeLock && document.visibilityState === 'visible') {
          lock = await nav.wakeLock.request('screen');
          if (cancelled) void lock.release().catch(() => undefined);
        }
      } catch { /* wake lock unavailable; screen may sleep as usual */ }
    };
    void acquire();
    const onVisible = () => { if (document.visibilityState === 'visible') void acquire(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  const load = useCallback(async () => {
    if (!pos) return;
    setLoading(true);
    try {
      const filtering = filterMode === 'lines';
      const params = new URLSearchParams({ lat: String(pos.lat), lng: String(pos.lng) });
      if (filtering) {
        // Server matches on Mode|Line; WA/heritage ticks are filtered here.
        const liveKeys = [...selectedLines]
          .filter((k) => !k.startsWith('Western Australia') && !k.startsWith('Heritage') && !k.startsWith('Freight'))
          .map((k) => k.split('|').slice(1).join('|'));
        params.set('lines', liveKeys.join(','));
      }
      // One retry: a deploy blip or slow feed can make Cloudflare return
      // an HTML error page, which must never surface as a raw JSON parse
      // error or wipe the trains already on screen.
      type TrainsResponse = {
        trains?: LiveTrain[]; error?: string; updatedAt?: string;
        summary?: LineSummary[]; matchedTotal?: number;
      };
      let data: TrainsResponse | null = null;
      for (let attempt = 0; attempt < 2 && !data; attempt++) {
        try {
          const res = await fetch(`/api/trains?${params.toString()}`);
          const type = res.headers.get('content-type') || '';
          if (!type.includes('application/json')) throw new Error('non-json');
          const parsed = await res.json() as TrainsResponse;
          if (!res.ok) throw new Error(parsed?.error || 'Live train data is unavailable right now.');
          data = parsed;
        } catch (e) {
          if (attempt === 1) {
            throw new Error(e instanceof Error && !/non-json|Unexpected token|not valid JSON/i.test(e.message)
              ? e.message
              : 'Live trains are taking a moment — retrying automatically. Tap Refresh trains if this stays.');
          }
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      if (!data) throw new Error('Live train data is unavailable right now.');
      const live = data.trains ?? [];
      setSummary(data.summary ?? []);
      setMatchedTotal(data.matchedTotal ?? null);
      let estimatedAll: LiveTrain[] = [];
      try {
        const hRes = await fetch(`/heritage.json?v=${Date.now()}`);
        if (hRes.ok) {
          const hData = (await hRes.json()) as { railways: HeritageRailway[] };
          setHeritageList(hData.railways.map((r) => ({ name: r.name, state: r.state })));
          estimatedAll = [
            ...estimatedHeritage(hData.railways, new Date(), pos, Number.POSITIVE_INFINITY),
            ...estimatedWA(new Date(), pos, true),
          ];
          const upcoming: Record<string, string[]> = {};
          const lines: Record<string, [number, number][]> = {};
          await Promise.all(FREIGHT_CORRIDORS.map(async (c) => {
            try {
              let fData = freightDataRef.current.get(c.file);
              if (!fData) {
                const fRes = await fetch(c.file);
                if (!fRes.ok) return;
                fData = (await fRes.json()) as FreightData;
                freightDataRef.current.set(c.file, fData);
              }
              estimatedAll = [...estimatedAll,
                ...estimatedFreight(fData, new Date(), pos, c.label)];
              upcoming[c.label] = upcomingFreight(fData, new Date());
              if (fData.line) lines[c.label] = fData.line;
            } catch { /* one corridor failing must not lose the other */ }
          }));
          setFreightUpcoming(upcoming);
          setFreightLines(lines);
        }
      } catch { /* heritage estimates are optional */ }
      // Community freight predictions from members' freight sightings,
      // computed here on-device (cached 5 min; the 20s refresh reuses it).
      try {
        if (supabase) {
          if (!freightSightingsRef.current ||
              Date.now() - freightSightingsRef.current.at > 5 * 60000) {
            const { data: rows } = await supabase
              .from('sightings')
              .select('spotted_at, latitude, longitude, title, loco, location_name, description')
              .eq('category', 'freight')
              .order('spotted_at', { ascending: false })
              .limit(1000);
            freightSightingsRef.current = {
              at: Date.now(), rows: (rows ?? []) as FreightSighting[],
            };
          }
          const rows = freightSightingsRef.current.rows;
          setFreightSightingCount(rows.length);
          const preds = predictFreight(rows, new Date());
          setPredictions(preds);
          estimatedAll = [...estimatedAll,
            ...preds.filter((pr) => isActiveNow(pr)).map((pr) => predictedTrain(pr, pos))];
        }
      } catch { /* predictions are optional */ }
      const estCounts: Record<string, number> = {};
      for (const t of estimatedAll) {
        const k = estimatedKey(t);
        estCounts[k] = (estCounts[k] ?? 0) + 1;
      }
      setEstimatedCounts(estCounts);
      let shown: LiveTrain[];
      if (filtering) {
        shown = [...live, ...estimatedAll.filter((t) => selectedLines.has(estimatedKey(t)))]
          .sort((a, b) => a.distanceKm - b.distanceKm)
          .slice(0, 100);
      } else {
        // Closest 20 live, plus estimated WA/heritage within 50 km.
        shown = [...live.slice(0, 20), ...estimatedAll.filter((t) => !t.freight && !t.predicted && t.distanceKm <= 50)];
      }
      try {
        // Geometry for wherever the shown trains are, not just near the
        // member — interstate selections snap and pause like local ones.
        const segs = await railSegmentsFor([pos, ...shown]);
        railSegsRef.current = segs;
        // Freight pins already sit on the corridor polyline; snapping
        // could pull them onto a parallel broad-gauge line instead.
        const snapped = snapToRail(shown.filter((t) => !t.freight && !t.predicted), segs);
        let si = 0;
        shown = shown.map((t) => (t.freight || t.predicted ? t : snapped[si++]));
        for (const t of shown) {
          const stations = stationsNear(t.lat, t.lng);
          if (stations.some(([slat, slng]) => haversineKm(t.lat, t.lng, slat, slng) < 0.15)) {
            t.atStation = true;
          }
        }
      } catch { /* unsnapped pins are fine */ }
      // Calculate speed from movement between position updates when the
      // feed doesn't report it (e.g. Metro).
      for (const t of shown) {
        if (t.estimated) continue;
        const key = `${t.mode}|${t.label}`;
        // How long has this train sat at (near enough) the same reported
        // spot at a station? Feeds often keep reporting the station
        // coordinates for a while after departure, so the pin uses this
        // to start creeping away once a normal dwell has passed.
        if (t.atStation) {
          const dwell = dwellRef.current.get(key);
          const movedKm = dwell ? haversineKm(dwell.lat, dwell.lng, t.lat, t.lng) : 1;
          if (!dwell || movedKm > 0.025) {
            // Still arriving/departing in the feed: not dwelling yet.
            dwellRef.current.set(key, { lat: t.lat, lng: t.lng, since: null });
            t.dwellS = 0;
          } else {
            if (dwell.since == null) dwell.since = Date.now() - 20000;
            dwell.lat = t.lat;
            dwell.lng = t.lng;
            t.dwellS = (Date.now() - dwell.since) / 1000;
          }
        } else {
          dwellRef.current.delete(key);
        }
        const at = Date.now(); // receipt time; feed timestamps often repeat
        const prev = prevPosRef.current.get(key);
        if (t.speedKmh == null && prev && at > prev.at) {
          const distKm = haversineKm(prev.lat, prev.lng, t.lat, t.lng);
          const hours = (at - prev.at) / 3600000;
          if (distKm > 0.02 && hours > 0) {
            const calc = Math.min(200, Math.round(distKm / hours));
            t.speedKmh = prev.speed != null && !(prev.speed < 5 && calc >= 10)
              ? Math.round((prev.speed + calc) / 2)
              : calc;
          } else if (prev.speed != null) {
            t.speedKmh = prev.speed;
          }
        }
        // Only move the baseline when the train actually moved, so speed
        // is measured over the full distance/time between real updates.
        if (!prev || haversineKm(prev.lat, prev.lng, t.lat, t.lng) > 0.02) {
          prevPosRef.current.set(key, { lat: t.lat, lng: t.lng, at, speed: t.speedKmh });
        } else if (t.atStation) {
          prev.at = at - 20000;
          prev.lat = t.lat;
          prev.lng = t.lng;
        } else if (t.speedKmh != null) {
          prev.speed = t.speedKmh;
        }
      }
      try { localStorage.setItem('trnspttr-prev-pos', JSON.stringify([...prevPosRef.current.entries()].slice(-100))); } catch { /* ignore */ }
      setTrains(shown);
      // Selection just changed: reframe once to include every shown
      // train on the selected lines.
      if (filtering && pendingFitRef.current != null && shown.length > 0 && mapRef.current) {
        pendingFitRef.current = null;
        const map = mapRef.current;
        if (shown.length === 1) {
          map.setView([shown[0].lat, shown[0].lng], Math.max(map.getZoom(), 12));
        } else {
          const bounds = L.latLngBounds(shown.map((t) => [t.lat, t.lng] as L.LatLngExpression));
          map.fitBounds(bounds.pad(0.15), { maxZoom: 14 });
        }
      }
      setUpdatedAt(data.updatedAt ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live train data is unavailable right now.');
    } finally {
      setLoading(false);
    }
  }, [pos, filterMode, selectedLines]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), 20000);
    return () => window.clearInterval(t);
  }, [load]);

  // Map
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current).setView([-37.8136, 144.9631], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
    }).addTo(map);
    routesRef.current = L.layerGroup().addTo(map);
    freightRef.current = L.layerGroup().addTo(map);
    markersRef.current = L.layerGroup().addTo(map);
    // 📹 railcam markers: always shown, never counted as trains; tap
    // jumps straight to that cam playing in the Railcams tab.
    // Live map keeps Australian cams only (world cams live on the Sightings Map).
    if (onWatchRailcam) addRailcamMarkers(map, onWatchRailcam, { countries: ['Australia', 'New Zealand', 'United Kingdom'] });
    mapRef.current = map;
    const t = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
    };
  }, []);

  // Draw full coloured route lines under the train pins for whichever
  // regions the shown trains (and the member) are in.
  useEffect(() => {
    try { localStorage.setItem('trnspttr-live-routes', showRoutes ? 'on' : 'off'); } catch { /* ignore */ }
    const group = routesRef.current;
    if (!group) return;
    if (!showRoutes) {
      group.clearLayers();
      routeKeyRef.current = '';
      return;
    }
    const needed = new Set<string>();
    if (pos) for (const name of routeRegionsAt(pos.lat, pos.lng)) needed.add(name);
    for (const t of trains) for (const name of routeRegionsAt(t.lat, t.lng)) needed.add(name);
    const key = [...needed].sort().join(',');
    if (!key || key === routeKeyRef.current) return;
    let cancelled = false;
    void (async () => {
      const loaded = await Promise.all([...needed].map(loadRoutes));
      if (cancelled || !routesRef.current) return;
      routeKeyRef.current = key;
      const layer = routesRef.current;
      layer.clearLayers();
      const merged = new Map<string, RailSegment[]>();
      for (const colours of loaded) {
        for (const [colour, segs] of Object.entries(colours)) {
          merged.set(colour, [...(merged.get(colour) ?? []), ...segs]);
        }
      }
      const toLines = (segs: RailSegment[]) =>
        segs.map(([lat1, lng1, lat2, lng2]) => [[lat1, lng1], [lat2, lng2]] as L.LatLngExpression[]);
      // White casing first so colours stay readable over map detail.
      for (const segs of merged.values()) {
        L.polyline(toLines(segs), {
          color: '#ffffff', weight: 6, opacity: 0.55, interactive: false,
        }).addTo(layer);
      }
      for (const [colour, segs] of merged) {
        L.polyline(toLines(segs), {
          color: colour, weight: 3.5, opacity: 0.9, interactive: false,
        }).addTo(layer);
      }
    })();
    return () => { cancelled = true; };
  }, [trains, pos, showRoutes]);


  // Draw each ticked freight corridor (dashed grey) so members can see
  // the path the estimate pins follow.
  useEffect(() => {
    const group = freightRef.current;
    if (!group) return;
    group.clearLayers();
    if (filterMode !== 'lines') return;
    for (const c of FREIGHT_CORRIDORS) {
      const line = freightLines[c.label];
      if (!selectedLines.has(freightKey(c.label)) || !line || line.length < 2) continue;
      L.polyline(line as L.LatLngExpression[], {
        color: '#ffffff', weight: 6, opacity: 0.45, interactive: false,
      }).addTo(group);
      L.polyline(line as L.LatLngExpression[], {
        color: '#6b7280', weight: 3.5, opacity: 0.95, dashArray: '8 6', interactive: false,
      }).addTo(group);
    }
  }, [filterMode, selectedLines, freightLines, trains]);

  useEffect(() => {
    const map = mapRef.current;
    const group = markersRef.current;
    if (!map || !group) return;
    const bounds: L.LatLngExpression[] = [];
    // User dot: replace each time (it rarely moves).
    group.eachLayer((layer) => {
      if ((layer as L.CircleMarker).options?.fillColor === '#2fbf71') group.removeLayer(layer);
    });
    if (pos) {
      L.circleMarker([pos.lat, pos.lng], {
        radius: 8, color: '#fff', weight: 2, fillColor: '#2fbf71', fillOpacity: 1,
      }).addTo(group).bindPopup('You are here');
      bounds.push([pos.lat, pos.lng]);
    }
    // Reuse train markers and glide them to their new reported position over
    // ~25s, so movement is visible between 20s refreshes instead of jumping.
    const seen = new Set<string>();
    const animations: {
      entry: { marker: L.Marker; lat: number; lng: number; stopUntil?: number; stopLat?: number; stopLng?: number };
      fromLat: number; fromLng: number; toLat: number; toLng: number; freight?: boolean;
    }[] = [];
    const occurrences = new Map<string, number>();
    trains.forEach((t, i) => {
      const baseKey = `${t.mode}|${t.label}|${t.destination ?? ''}`;
      const occ = occurrences.get(baseKey) ?? 0;
      occurrences.set(baseKey, occ + 1);
      const key = `${baseKey}|${occ}`;
      seen.add(key);
      const colour = t.predicted ? '#8b5cf6' : lineColour(t.mode, t.route);
      const icon = L.divIcon({
        className: 'trn-pin-wrap',
        html: `<div class="live-train-icon" aria-hidden="true">
          ${t.bearing != null ? `<span class="live-train-arrow" style="transform: translate(-50%,-50%) rotate(${t.bearing}deg)${colour ? `;color:${colour}` : ''}">▲</span>` : ''}
          <span style="display:block;${t.bearing != null && t.bearing > 180 ? 'transform: scaleX(-1);' : ''}">${trainIconSvg(t.freight || t.predicted ? 'Freight' : t.mode, t.freight || t.predicted ? 58 : 44)}</span>
          <span class="live-train-num"${colour ? ` style="background:${colour};color:${lineTextColour(colour)}"` : ''}>${i + 1}</span>
        </div>`,
        iconSize: [64, 56],
        iconAnchor: [28, 22],
      });
      const popup = `<strong>${i + 1}. ${t.mode} ${t.label}</strong>` +
        (t.route ? `<br/>${colour ? `<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${colour};border:1px solid #fff;vertical-align:-1px"></span> ` : ''}${t.route} line` : '') +
        (t.destination ? `<br/>to ${t.destination}` : '') +
        `<br/>${t.distanceKm.toFixed(2)} km away` +
        (t.speedKmh != null ? `<br/>${t.speedKmh} km/h ${compass(t.bearing)}` : '') +
        (t.detail ? `<br/>${t.detail}` : '');
      const ageS = t.timestamp ? Math.min(20, Math.max(0, Date.now() / 1000 - t.timestamp)) : 0;
      // A train reported at a station for longer than a normal dwell has
      // almost certainly departed, even if the feed still reports the
      // station coordinates. Creep away along the track, accelerating
      // gently and capped, until the feed catches up.
      const dwellS = t.dwellS ?? 0;
      const departM = t.atStation && dwellS > 55
        ? Math.min(700, 2.5 * (dwellS - 55) + 0.05 * (dwellS - 55) * (dwellS - 55))
        : 0;
      const driftM = t.estimated
        ? 0
        : departM > 0
          ? departM
          : t.atStation || (t.speedKmh != null && t.speedKmh < 5)
            ? 0
            : (((t.speedKmh ?? 35) * 1000) / 3600) * Math.min(ageS + 15, 25);
      const brg = ((t.bearing ?? 0) * Math.PI) / 180;
      let cappedDriftM = driftM;
      if (driftM > 0 && departM === 0 && !t.atStation && (t.speedKmh == null || t.speedKmh < 85)) {
        const kx = 111320 * Math.cos((t.lat * Math.PI) / 180);
        for (const [slat, slng] of stationsNear(t.lat, t.lng)) {
          const dx = (slng - t.lng) * kx;
          const dy = (slat - t.lat) * 111320;
          const aheadM = dx * Math.sin(brg) + dy * Math.cos(brg);
          const lateralM = Math.abs(dx * Math.cos(brg) - dy * Math.sin(brg));
          if (aheadM > 20 && aheadM < cappedDriftM && lateralM < 70) cappedDriftM = aheadM;
        }
      }
      const speedMs = Math.max(((t.speedKmh ?? 35) * 1000) / 3600, cappedDriftM / 20);
      const toLat = t.lat + (cappedDriftM * Math.cos(brg)) / 111320;
      const toLng = t.lng + (cappedDriftM * Math.sin(brg)) / (111320 * Math.cos((t.lat * Math.PI) / 180));
      const cappedAtStation = cappedDriftM < driftM;
      const existing = trainMarkersRef.current.get(key);
      if (existing) {
        existing.marker.setIcon(icon).setPopupContent(popup);
        // Minimum visible stop: arriving at a station cap holds the pin
        // there for ~22s after the glide arrives, even if the next feed
        // update already reports the train beyond the station. Released
        // early if the feed jumps far ahead or departure creep begins.
        if (cappedAtStation) {
          existing.stopUntil = Date.now() + 18000 + 40000;
          existing.stopLat = toLat;
          existing.stopLng = toLng;
        }
        // Departure creep does not clear the hold; the minimum stop
        // below takes precedence until it expires.
        // Keep travelling through refreshes: if the new target is behind
        // where the pin has already glided to (same reported position),
        // extend the glide from the pin's current spot instead of stopping.
        let destLat = toLat;
        let destLng = toLng;
        if (
          !cappedAtStation && existing.stopUntil && Date.now() < existing.stopUntil &&
          existing.stopLat != null && existing.stopLng != null &&
          haversineKm(existing.stopLat, existing.stopLng, t.lat, t.lng) < 0.8
        ) {
          destLat = existing.stopLat;
          destLng = existing.stopLng;
        } else if (cappedDriftM > 0) {
          const aheadM = ((existing.lat - t.lat) * Math.cos(brg) +
            (existing.lng - t.lng) * Math.sin(brg) * Math.cos((t.lat * Math.PI) / 180)) * 111320;
          if (cappedDriftM === driftM && aheadM > cappedDriftM - speedMs * 20) {
            destLat = existing.lat + (speedMs * 20 * Math.cos(brg)) / 111320;
            destLng = existing.lng + (speedMs * 20 * Math.sin(brg)) / (111320 * Math.cos((t.lat * Math.PI) / 180));
          }
        }
        // The feed often jumps from before a station to beyond it in one
        // update, so the station never appears ahead of the reported
        // position. Catch that case: if a station lies between the pin
        // and its destination, stop there first.
        const holding = existing.stopUntil != null && Date.now() < existing.stopUntil &&
          destLat === existing.stopLat && destLng === existing.stopLng;
        if (!holding && !t.estimated && departM === 0 && (t.speedKmh == null || t.speedKmh < 85)) {
          const kx = 111320 * Math.cos((existing.lat * Math.PI) / 180);
          const vx = (destLng - existing.lng) * kx;
          const vy = (destLat - existing.lat) * 111320;
          const len2 = vx * vx + vy * vy;
          if (len2 > 100 * 100) {
            let bestF = 1;
            let bestStation: [number, number] | null = null;
            for (const [slat, slng] of stationsNear(t.lat, t.lng)) {
              const sx = (slng - existing.lng) * kx;
              const sy = (slat - existing.lat) * 111320;
              const f = (sx * vx + sy * vy) / len2;
              if (f <= 0.05 || f >= 0.95 || f >= bestF) continue;
              const lateralM = Math.abs(sx * vy - sy * vx) / Math.sqrt(len2);
              if (lateralM >= 70) continue;
              // Don't re-stop at a station whose hold just expired.
              if (
                existing.stopUntil && Date.now() >= existing.stopUntil &&
                existing.stopLat != null && existing.stopLng != null &&
                haversineKm(existing.stopLat, existing.stopLng, slat, slng) < 0.1
              ) continue;
              bestF = f;
              bestStation = [slat, slng];
            }
            if (bestStation) {
              destLat = bestStation[0];
              destLng = bestStation[1];
              existing.stopUntil = Date.now() + 18000 + 40000;
              existing.stopLat = destLat;
              existing.stopLng = destLng;
            }
          }
        }
        animations.push({ entry: existing, fromLat: existing.lat, fromLng: existing.lng, toLat: destLat, toLng: destLng, freight: t.freight || t.predicted });
      } else {
        // New pin: start at the reported position and glide immediately,
        // so there's no static wait for the first refresh.
        const marker = L.marker([t.lat, t.lng], { icon, title: `${t.mode} ${t.label}` })
          .addTo(group).bindPopup(popup);
        const entry: { marker: L.Marker; lat: number; lng: number; stopUntil?: number; stopLat?: number; stopLng?: number } =
          { marker, lat: t.lat, lng: t.lng };
        if (cappedAtStation) {
          entry.stopUntil = Date.now() + 18000 + 40000;
          entry.stopLat = toLat;
          entry.stopLng = toLng;
        }
        trainMarkersRef.current.set(key, entry);
        animations.push({ entry, fromLat: t.lat, fromLng: t.lng, toLat, toLng, freight: t.freight || t.predicted });
      }
      bounds.push([t.lat, t.lng]);
    });
    for (const [key, entry] of trainMarkersRef.current) {
      if (!seen.has(key)) { group.removeLayer(entry.marker); trainMarkersRef.current.delete(key); }
    }
    let raf = 0;
    if (animations.length && animations.length <= 60) {
      const start = performance.now();
      const step = (nowMs: number) => {
        const f = Math.min(1, (nowMs - start) / 18000);
        for (const a of animations) {
          a.entry.lat = a.fromLat + (a.toLat - a.fromLat) * f;
          a.entry.lng = a.fromLng + (a.toLng - a.fromLng) * f;
          // Keep gliding pins on the track through curves, not cutting
          // across roads on a straight line.
          if (!a.freight && railSegsRef.current.length) {
            const snapped = snapToRail(
              [{ mode: '', label: '', route: null, destination: null, lat: a.entry.lat, lng: a.entry.lng, bearing: null, speedKmh: null, distanceKm: 0, timestamp: null }],
              railSegsRef.current,
            )[0];
            a.entry.lat = snapped.lat;
            a.entry.lng = snapped.lng;
          }
          a.entry.marker.setLatLng([a.entry.lat, a.entry.lng]);
        }
        if (f < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    } else {
      for (const a of animations) {
        a.entry.lat = a.toLat; a.entry.lng = a.toLng;
        a.entry.marker.setLatLng([a.toLat, a.toLng]);
      }
    }
    // Only frame the trains on first load (or when switching preset);
    // refreshes just move the pins so the map stays where the member left it.
    if (!fittedRef.current && bounds.length > 0) {
      fittedRef.current = true;
      if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.2), { maxZoom: 15 });
      else map.setView(bounds[0], 14);
    }
    return () => cancelAnimationFrame(raf);
  }, [pos, trains]);

  // Assemble the filter tree: country > state/region > service > line.
  // Selection keys are unchanged from the pre-country tree, so members'
  // remembered ticks keep working.
  const tree: TreeCountry[] = (() => {
    const byCountry = new Map<string, Map<string, Map<string, TreeLine[]>>>();
    const add = (country: string, state: string, service: string, line: TreeLine) => {
      if (!byCountry.has(country)) byCountry.set(country, new Map());
      const byState = byCountry.get(country)!;
      if (!byState.has(state)) byState.set(state, new Map());
      const services = byState.get(state)!;
      if (!services.has(service)) services.set(service, []);
      services.get(service)!.push(line);
    };
    for (const s of summary) {
      const isNZ = s.state === 'New Zealand';
      const isUK = s.state === 'United Kingdom';
      const region = isUK
        ? (UK_GROUPS[s.mode] ?? 'Regional England')
        : isNZ
          ? (s.mode === 'Auckland Transport' ? 'Auckland' : 'Wellington')
          : s.state;
      add(isUK ? UK_COUNTRY : isNZ ? NZ_COUNTRY : AU_COUNTRY, region, s.mode,
        { key: `${s.state}|${s.mode}|${s.line}`, label: s.line, count: s.count });
    }
    for (const line of WA_LINES) {
      const key = `Western Australia (estimated)|Transperth|${line.name}`;
      add(AU_COUNTRY, 'Western Australia (estimated)', 'Transperth',
        { key, label: line.name, count: estimatedCounts[key] ?? 0 });
    }
    for (const c of FREIGHT_CORRIDORS) {
      const key = freightKey(c.label);
      add(AU_COUNTRY, 'Freight (timetable estimate)', c.group,
        { key, label: c.label, count: estimatedCounts[key] ?? 0 });
    }
    add(AU_COUNTRY, 'Freight (timetable estimate)', 'Community predictions',
      { key: PREDICTED_KEY, label: '🔮 Predicted freight (community)',
        count: predictions.length });
    for (const r of heritageList) {
      const service = STATE_FULL[r.state] ?? r.state;
      const key = `Heritage (scheduled)|${service}|${r.name}`;
      if (r.state === 'NZ') {
        add(NZ_COUNTRY, 'Estimated (scheduled)', 'Long-distance & heritage',
          { key, label: r.name, count: estimatedCounts[key] ?? 0 });
      } else if (r.state === 'UK') {
        add(UK_COUNTRY, 'Heritage (scheduled)', 'Heritage railways',
          { key, label: r.name, count: estimatedCounts[key] ?? 0 });
      } else {
        add(AU_COUNTRY, 'Heritage (scheduled)', service,
          { key, label: r.name, count: estimatedCounts[key] ?? 0 });
      }
    }
    const order = (list: string[], name: string) => {
      const i = list.indexOf(name);
      return i === -1 ? list.length : i;
    };
    const stateOrder = ['Victoria', 'New South Wales', 'Queensland', 'South Australia',
      'Western Australia (estimated)', 'ACT', 'Auckland', 'Wellington',
      'Freight (timetable estimate)', 'Heritage (scheduled)', 'Estimated (scheduled)',
      'London TfL', 'London & South East', 'Intercity', 'Regional England', 'Scotland', 'Wales'];
    return [AU_COUNTRY, NZ_COUNTRY, UK_COUNTRY]
      .filter((country) => byCountry.has(country))
      .map((country) => ({
        name: country,
        states: [...byCountry.get(country)!.entries()]
          .sort((a, b) => order(stateOrder, a[0]) - order(stateOrder, b[0]) || a[0].localeCompare(b[0]))
          .map(([name, services]) => ({
            name,
            services: [...services.entries()]
              .sort((a, b) => order(SERVICE_ORDER, a[0]) - order(SERVICE_ORDER, b[0]) || a[0].localeCompare(b[0]))
              .map(([serviceName, lines]) => ({
                name: serviceName,
                lines: lines.sort((a, b) =>
                  (a.label === 'Other' ? 1 : 0) - (b.label === 'Other' ? 1 : 0) ||
                  a.label.localeCompare(b.label)),
              })),
          })),
      }));
  })();

  const treeRow = (
    label: string, count: number, depth: number, keys: string[],
    expandKey: string | null, colour?: string | null,
  ) => {
    const ticked = keys.filter((k) => selectedLines.has(k)).length;
    const isOpen = expandKey ? expanded.has(expandKey) : false;
    return (
      <div className="live-tree-row" style={{ paddingLeft: depth * 22 }} key={expandKey ?? keys[0]}>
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
          checked={keys.length > 0 && ticked === keys.length}
          ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < keys.length; }}
          onChange={(e) => toggleLines(keys, e.target.checked)}
          aria-label={`Show ${label}`}
        />
        {colour && <span className="line-dot" style={{ background: colour }} aria-hidden="true" />}
        <span className={depth === 0 ? 'live-tree-state' : undefined}>{label}</span>
        <span className="live-tree-count">{count}</span>
      </div>
    );
  };

  return (
    <section aria-label="Live trains near you">
      <LinesideCheckin
        profile={profile}
        railSegmentsFor={railSegmentsFor}
        freightCorridors={FREIGHT_CORRIDORS}
      />
      <div className="card">
        <h2>📡 Live trains near you</h2>
        <p className="muted small">
          By default, the 20 closest live trains to your GPS location — Metro & V/Line (VIC), Sydney Trains, TrainLink & Sydney Metro (NSW), Queensland Rail (QLD), Adelaide Metro trains & trams (SA) and Canberra Light Rail (ACT) — plus estimated Transperth (WA) trains and scheduled heritage trains within 50 km (estimated from timetables, since WA publishes no live feed). Or tap “Choose lines” and tick the states, services and lines you care about, wherever they are — including Melbourne–Adelaide and Sydney–Melbourne freight paths estimated from the ARTC Master Train Plan working timetable (booked paths only; freight may run early, late or not at all). Refreshed every
          20 seconds. Heritage services can be cancelled for fire bans or extreme weather — check with the operator before heading out.
          Live data: Transport Victoria, Transport for NSW, Translink Queensland, Adelaide Metro and Transport Canberra open data. UK live data: railinfo.uk (Network Rail / National Rail Darwin) · Powered by TfL Open Data. UK positions are estimated from signalling, not GPS.
        </p>
        <p className="muted small">
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Metro', 36) }} /> Metro suburban
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Regional', 36) }} /> Regional (V/Line / TrainLink)
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Sydney Trains', 36) }} /> Sydney Trains
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Sydney Metro', 36) }} /> Sydney Metro
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Queensland Rail', 36) }} /> Queensland Rail
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Adelaide Metro', 36) }} /> Adelaide Metro
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Canberra Light Rail', 36) }} /> Canberra Light Rail
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Transperth', 36) }} /> Transperth WA (estimated)
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Heritage', 36) }} /> Heritage (estimated, within 50 km)
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Freight', 36) }} /> Freight paths (timetable estimate, tick in Choose lines)
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="row">
          <button type="button" className="btn btn-small" onClick={locate}>📍 Update my location</button>
          <button type="button" className="btn btn-small" onClick={() => void load()} disabled={loading || !pos}>
            {loading ? 'Loading…' : 'Refresh trains'}
          </button>
          {updatedAt && (
            <span className="muted small">
              Updated {new Date(updatedAt).toLocaleTimeString('en-AU')}
            </span>
          )}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button
            type="button"
            className={`btn btn-small${filterMode === 'closest' ? ' btn-primary' : ''}`}
            onClick={() => { fittedRef.current = false; setFilterMode('closest'); }}
          >📍 Closest 20</button>
          <button
            type="button"
            className={`btn btn-small${filterMode === 'lines' ? ' btn-primary' : ''}`}
            onClick={() => { fittedRef.current = false; setFilterMode('lines'); setTreeOpen(true); }}
          >✓ My lines{selectedLines.size ? ` (${selectedLines.size} ticked)` : ''}</button>
          <button
            type="button" className="btn btn-small" aria-expanded={treeOpen}
            onClick={() => setTreeOpen((o) => !o)}
          >{treeOpen ? '▾ Hide lines' : '▸ Choose lines'}</button>
          <button
            type="button"
            className={`btn btn-small${showRoutes ? ' btn-primary' : ''}`}
            aria-pressed={showRoutes}
            onClick={() => setShowRoutes((s) => !s)}
          >🎨 Route colours</button>
          {selectedLines.size > 0 && (
            <button
              type="button" className="btn btn-small btn-ghost"
              onClick={() => { setSelectedLines(new Set()); setFilterMode('closest'); }}
            >Clear ticks</button>
          )}
        </div>
        {filterMode === 'lines' && (
          <p className="muted small" style={{ marginBottom: 0 }}>
            {selectedLines.size === 0
              ? 'No lines ticked yet — open “Choose lines” and tick a country, state, service or line.'
              : `Showing ${trains.length} train${trains.length === 1 ? '' : 's'} on your ticked lines${matchedTotal != null && matchedTotal > 100 ? ` (closest 100 of ${matchedTotal} live matches)` : ''}. Your ticks are remembered on this device.`}
          </p>
        )}
        {treeOpen && (
          <div className="live-tree" aria-label="Choose countries, states, services and lines">
            {tree.length === 0 && <p className="muted small">Loading lines…</p>}
            {tree.map((country) => {
              const countryKeys = country.states.flatMap(
                (st) => st.services.flatMap((sv) => sv.lines.map((l) => l.key)));
              const countryCount = country.states.reduce(
                (a, st) => a + st.services.reduce(
                  (x, sv) => x + sv.lines.reduce((y, l) => y + l.count, 0), 0), 0);
              return (
                <div key={country.name}>
                  {treeRow(country.name, countryCount, 0, countryKeys, country.name)}
                  {expanded.has(country.name) && country.states.map((state) => {
                    const stateKeys = state.services.flatMap((sv) => sv.lines.map((l) => l.key));
                    const stateCount = state.services.reduce(
                      (a, sv) => a + sv.lines.reduce((x, l) => x + l.count, 0), 0);
                    const stateExpandKey = `${country.name}|${state.name}`;
                    return (
                      <div key={stateExpandKey}>
                        {treeRow(state.name, stateCount, 1, stateKeys, stateExpandKey)}
                        {expanded.has(stateExpandKey) && state.services.map((service) => {
                          const serviceKeys = service.lines.map((l) => l.key);
                          const serviceCount = service.lines.reduce((a, l) => a + l.count, 0);
                          const serviceExpandKey = `${stateExpandKey}|${service.name}`;
                          return (
                            <div key={serviceExpandKey}>
                              {treeRow(service.name, serviceCount, 2, serviceKeys, serviceExpandKey)}
                              {expanded.has(serviceExpandKey) && service.lines.map((line) =>
                                treeRow(line.label, line.count, 3, [line.key], null,
                                  lineColour(service.name, line.label) ??
                                  (state.name.includes('scheduled)') ? '#1d7a3a' : state.name.startsWith('Freight') ? '#6b7280' : null)))}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        )}
      </div>
      {filterMode === 'lines' && FREIGHT_CORRIDORS
        .filter((c) => selectedLines.has(freightKey(c.label))
          && ((freightUpcoming[c.label]?.length ?? 0) > 0
            || c.label === 'Maroona–Portland'))
        .map((c) => (
          <div className="card" key={c.label}>
            <strong>🚂 Upcoming {c.label} freight paths today</strong>
            {freightFireWarning(c.label, new Date()) && (
              <div className="small"><strong>{FREIGHT_FIRE_WARNING}</strong></div>
            )}
            {c.label === 'Maroona–Portland' && (
              <div className="muted small">No booked paths in the current ARTC Master Train Plan — Portland grain runs as-required, so there are no pins to show yet. The dashed line is the corridor; if a future timetable books paths, they’ll appear here.</div>
            )}
            {(freightUpcoming[c.label] ?? []).map((u) => (
              <div className="muted small" key={u}>{u}</div>
            ))}
            <div className="muted small">{c.label.includes('Maryvale')
              ? 'Booked paths from a 2016 timetable — times may have changed, and freight may run early, late or not at all. Times beyond Pakenham to/from Maryvale paper mill are estimated from distance and average speed (~96 km, ~110 min), not from the 2016 PDF. Grey dashed line on the map is the corridor; pins follow the actual railway.'
              : c.group.startsWith('Vic freight')
              ? 'Booked paths from a 2016 timetable — times may have changed, and freight may run early, late or not at all. Grey dashed line on the map is the corridor; pins follow the actual railway.'
              : 'Booked paths from the ARTC Master Train Plan — freight may run early, late or not at all. Grey dashed line on the map is the corridor; pins follow the actual railway.'}</div>
          </div>
        ))}
      {filterMode === 'lines' && selectedLines.has(PREDICTED_KEY) && (
        <div className="card">
          <strong>🔮 Predicted freight (community)</strong>
          {predictions.length === 0 ? (
            <div className="muted small">
              Not enough freight sightings yet to spot a pattern
              {freightSightingCount != null
                ? ` — ${freightSightingCount} freight sighting${freightSightingCount === 1 ? '' : 's'} so far`
                : ''}.
              Post freight sightings (same place, same weekday, similar time)
              and predictions will appear here. A pattern needs sightings on
              at least two different days.
            </div>
          ) : (
            <>
              {predictions.slice(0, 8).map((pr) => (
                <div className="muted small" key={pr.id}>
                  {pr.kind === 'sequence'
                    ? <>🔮 {pr.label} — projected from sightings today, last seen near {pr.locationName}</>
                    : <>🔮 {pr.label} — {WEEKDAYS[pr.weekday]}s about {fmtMins(pr.windowStartMin)}–{fmtMins(pr.windowEndMin)} near {pr.locationName}</>}
                  {' '}· {pr.confidence} confidence · based on {pr.count} sighting{pr.count === 1 ? '' : 's'}
                  {pos && <> · {haversineKm(pos.lat, pos.lng, pr.lat, pr.lng).toFixed(0)} km away</>}
                  {isActiveNow(pr) && <> · <strong>pin on map now</strong></>}
                </div>
              ))}
              <div className="muted small">
                Community-predicted from member sighting patterns — not
                official. Freight may run early, late or not at all. Purple
                pins show when a predicted window is near.
              </div>
            </>
          )}
        </div>
      )}
      <div ref={containerRef} className="map" role="application" aria-label="Map of live trains near you" />
      <div className="card">
        {trains.length === 0 && !error && (
          <p className="muted">{loading ? 'Finding trains…' : filterMode === 'lines' ? 'No trains on your ticked lines right now.' : 'No live trains found nearby right now.'}</p>
        )}
        {trains.map((t, i) => (
          <div className="comment" key={`${t.mode}-${t.label}-${i}`}>
            <div className="msg-head">
              <strong>
                <span dangerouslySetInnerHTML={{ __html: trainIconSvg(t.freight || t.predicted ? 'Freight' : t.mode, t.freight || t.predicted ? 52 : 40) }} />{' '}
                {i + 1}. {t.mode} {t.label}
              </strong>
              <span className="pill pill-signal">{t.distanceKm.toFixed(2)} km</span>
            </div>
            <div className="muted small">
              {t.destination && <><strong>to {t.destination}</strong> · </>}
              {t.estimated && <>estimated from timetable · </>}
              {t.route && (
                <>
                  {lineColour(t.mode, t.route) ? (
                    <span
                      className="line-chip"
                      style={{
                        background: lineColour(t.mode, t.route) ?? undefined,
                        color: lineTextColour(lineColour(t.mode, t.route) ?? '#ffc72c'),
                      }}
                    >
                      {t.route} line
                    </span>
                  ) : (
                    <>{t.route} line</>
                  )}{' '}
                  ·{' '}
                </>
              )}
              {t.speedKmh != null
                ? t.speedKmh === 0
                  ? 'Stopped'
                  : `${t.speedKmh} km/h heading ${compass(t.bearing)}`
                : 'Speed unknown'}
              {t.timestamp && (
                <> · reported {new Date(t.timestamp * 1000).toLocaleTimeString('en-AU')}</>
              )}
              {t.detail && (
                <span dangerouslySetInnerHTML={{ __html: `<br/>${t.detail}` }} />
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
