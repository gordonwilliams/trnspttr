import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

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
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
function compass(bearing: number | null): string {
  if (bearing == null) return '';
  return COMPASS[Math.round(bearing / 45) % 8];
}


// Train-type icons: Metro suburban set (blue) vs V/Line VLocity (purple/orange).
function trainIconSvg(mode: string, size = 44): string {
  const vline = /v\/?line/i.test(mode);
  const puffing = /puffing/i.test(mode);
  const body = puffing ? '#1d7a3a' : vline ? '#5b2d8e' : '#0072bc';
  const stripe = puffing ? '#c0392b' : vline ? '#f26522' : '#ffc72c';
  const nose = puffing ? '#14532d' : vline ? '#f26522' : '#0b2a4a';
  return `<svg width="${size}" height="${Math.round(size * 0.62)}" viewBox="0 0 64 40" aria-hidden="true">
    <path d="M4 26 L4 12 Q4 8 9 8 L42 8 Q52 8 58 18 L60 22 Q61 26 56 26 Z" fill="${body}"/>
    <path d="M46 10 Q53 12 57 19 L44 19 Z" fill="${nose}"/>
    <rect x="8" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="17" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="26" y="12" width="7" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="35" y="12" width="6" height="6" rx="1" fill="#d9f2ff"/>
    <rect x="4" y="21" width="56" height="3" fill="${stripe}"/>
    <circle cx="14" cy="30" r="4" fill="#12212f"/><circle cx="14" cy="30" r="1.6" fill="#9fb3c8"/>
    <circle cx="48" cy="30" r="4" fill="#12212f"/><circle cx="48" cy="30" r="1.6" fill="#9fb3c8"/>
    <rect x="2" y="34" width="60" height="2" rx="1" fill="#5b7186"/>
  </svg>`;
}


// Puffing Billy has no live GPS feed; estimate positions from the published
// timetable along the Belgrave-Lakeside-Gembrook line.
const PB_STATIONS: { name: string; lat: number; lng: number }[] = [
  { name: 'Belgrave', lat: -37.9115, lng: 145.3555 },
  { name: 'Selby', lat: -37.9197, lng: 145.3736 },
  { name: 'Menzies Creek', lat: -37.9258, lng: 145.3997 },
  { name: 'Clematis', lat: -37.9297, lng: 145.4136 },
  { name: 'Emerald', lat: -37.9325, lng: 145.4386 },
  { name: 'Lakeside', lat: -37.9397, lng: 145.4678 },
  { name: 'Wright', lat: -37.9447, lng: 145.4986 },
  { name: 'Cockatoo', lat: -37.9358, lng: 145.5247 },
  { name: 'Gembrook', lat: -37.9353, lng: 145.5458 },
];
interface PbJourney { from: number; to: number; dep: string; arr: string; days: 'daily' | 'fri-sun' }
const PB_JOURNEYS: PbJourney[] = [
  { from: 0, to: 5, dep: '10:00', arr: '11:00', days: 'daily' },
  { from: 0, to: 5, dep: '11:00', arr: '12:00', days: 'daily' },
  { from: 0, to: 5, dep: '12:30', arr: '13:30', days: 'daily' },
  { from: 0, to: 5, dep: '14:15', arr: '15:15', days: 'daily' },
  { from: 5, to: 0, dep: '11:30', arr: '12:30', days: 'daily' },
  { from: 5, to: 0, dep: '13:00', arr: '14:00', days: 'daily' },
  { from: 5, to: 0, dep: '14:30', arr: '15:30', days: 'daily' },
  { from: 5, to: 0, dep: '16:00', arr: '17:00', days: 'daily' },
  { from: 0, to: 8, dep: '11:00', arr: '12:50', days: 'fri-sun' },
  { from: 8, to: 0, dep: '15:00', arr: '16:50', days: 'fri-sun' },
];
function pbMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function estimatedPuffingBilly(now: Date): Omit<LiveTrain, 'distanceKm'>[] {
  const day = now.getDay(); // 0 Sun .. 6 Sat, local time
  const mins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const out: Omit<LiveTrain, 'distanceKm'>[] = [];
  for (const j of PB_JOURNEYS) {
    if (j.days === 'fri-sun' && ![0, 5, 6].includes(day)) continue;
    const dep = pbMinutes(j.dep);
    const arr = pbMinutes(j.arr);
    if (mins < dep || mins > arr) continue;
    const frac = (mins - dep) / (arr - dep);
    const idx = j.from + frac * (j.to - j.from);
    const a = PB_STATIONS[Math.floor(idx)];
    const b = PB_STATIONS[Math.min(PB_STATIONS.length - 1, Math.ceil(idx))];
    const f = idx - Math.floor(idx);
    const lat = a.lat + (b.lat - a.lat) * f;
    const lng = a.lng + (b.lng - a.lng) * f;
    const bearing = (Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180) / Math.PI;
    out.push({
      mode: 'Puffing Billy',
      label: 'Steam train (estimated)',
      route: 'Belgrave line',
      destination: PB_STATIONS[j.to].name,
      estimated: true,
      lat,
      lng,
      bearing: ((Math.round(bearing) % 360) + 360) % 360,
      speedKmh: null,
      timestamp: null,
    });
  }
  return out;
}
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export default function LiveTrains() {
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [trains, setTrains] = useState<LiveTrain[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);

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

  const load = useCallback(async () => {
    if (!pos) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/trains?lat=${pos.lat}&lng=${pos.lng}`);
      const data = (await res.json()) as { trains?: LiveTrain[]; error?: string; updatedAt?: string };
      if (!res.ok) throw new Error(data.error || 'Live train data is unavailable right now.');
      const live = data.trains ?? [];
      const estimated = estimatedPuffingBilly(new Date()).map((t) => ({
        ...t,
        distanceKm: Math.round(haversineKm(pos.lat, pos.lng, t.lat, t.lng) * 100) / 100,
      }));
      // Puffing Billy estimates are additional to the 10 closest live trains.
      setTrains([...live.slice(0, 10), ...estimated.sort((a, b) => a.distanceKm - b.distanceKm)]);
      setUpdatedAt(data.updatedAt ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live train data is unavailable right now.');
    } finally {
      setLoading(false);
    }
  }, [pos]);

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
    markersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const t = window.setTimeout(() => map.invalidateSize(), 150);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = markersRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    if (pos) {
      L.circleMarker([pos.lat, pos.lng], {
        radius: 8, color: '#fff', weight: 2, fillColor: '#2fbf71', fillOpacity: 1,
      }).addTo(group).bindPopup('You are here');
      bounds.push([pos.lat, pos.lng]);
    }
    trains.forEach((t, i) => {
      const icon = L.divIcon({
        className: 'trn-pin-wrap',
        html: `<div class="live-train-icon" aria-hidden="true">
          ${t.bearing != null ? `<span class="live-train-arrow" style="transform: translate(-50%,-50%) rotate(${t.bearing}deg) translateY(-26px)">▲</span>` : ''}
          <span style="display:block;${t.bearing != null && t.bearing > 180 ? 'transform: scaleX(-1);' : ''}">${trainIconSvg(t.mode)}</span>
          <span class="live-train-num">${i + 1}</span>
        </div>`,
        iconSize: [64, 56],
        iconAnchor: [32, 42],
      });
      L.marker([t.lat, t.lng], { icon, title: `${t.mode} ${t.label}` })
        .addTo(group)
        .bindPopup(
          `<strong>${i + 1}. ${t.mode} ${t.label}</strong>` +
            (t.destination ? `<br/>to ${t.destination}` : '') +
            `<br/>${t.distanceKm.toFixed(2)} km away` +
            (t.speedKmh != null ? `<br/>${t.speedKmh} km/h ${compass(t.bearing)}` : ''),
        );
      bounds.push([t.lat, t.lng]);
    });
    if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.2), { maxZoom: 15 });
    else if (bounds.length === 1) map.setView(bounds[0], 14);
  }, [pos, trains]);

  return (
    <section aria-label="Live trains near you">
      <div className="card">
        <h2>📡 Live trains near you</h2>
        <p className="muted small">
          The 10 closest Metro and V/Line trains to your GPS location, plus Puffing Billy estimates, refreshed every
          20 seconds. Live data: Transport Victoria open data.
        </p>
        <p className="muted small">
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Metro', 36) }} /> Metro suburban
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('V/Line', 36) }} /> V/Line regional
          {'  '}
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Puffing Billy', 36) }} /> Puffing Billy (estimated from timetable)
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
      </div>
      <div ref={containerRef} className="map" role="application" aria-label="Map of live trains near you" />
      <div className="card">
        {trains.length === 0 && !error && (
          <p className="muted">{loading ? 'Finding trains near you…' : 'No live trains found nearby right now.'}</p>
        )}
        {trains.map((t, i) => (
          <div className="comment" key={`${t.mode}-${t.label}-${i}`}>
            <div className="msg-head">
              <strong>
                <span dangerouslySetInnerHTML={{ __html: trainIconSvg(t.mode, 40) }} />{' '}
                {i + 1}. {t.mode} {t.label}
              </strong>
              <span className="pill pill-signal">{t.distanceKm.toFixed(2)} km</span>
            </div>
            <div className="muted small">
              {t.destination && <><strong>to {t.destination}</strong> · </>}
              {t.estimated && <>estimated from timetable · </>}
              {t.route && <>{t.route} line · </>}
              {t.speedKmh != null
                ? t.speedKmh === 0
                  ? 'Stopped'
                  : `${t.speedKmh} km/h heading ${compass(t.bearing)}`
                : 'Speed unknown'}
              {t.timestamp && (
                <> · reported {new Date(t.timestamp * 1000).toLocaleTimeString('en-AU')}</>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
