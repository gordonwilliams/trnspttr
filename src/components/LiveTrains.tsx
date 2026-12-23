import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { db } from '../lib/supabase';
import type { Profile } from '../lib/types';
import 'leaflet/dist/leaflet.css';
import { trainIconSvg } from '../lib/trainIcon';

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


// Heritage railways have no live GPS feeds; estimate positions from published
// timetables (public/heritage.json, refreshed weekly) and show those within
// 50 km of the member, additional to the 10 closest live trains.
interface HeritageStation { name: string; lat: number; lng: number }
interface HeritageJourney { from: number; to: number; dep: string; arr: string; days: string }
interface HeritageRailway {
  name: string; state: string; url?: string;
  // Annual closures as MM-DD, e.g. Puffing Billy does not run on Christmas Day.
  closedMonthDays?: string[];
  stations: HeritageStation[]; journeys: HeritageJourney[];
}
function minutes(t: string): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}
function dayMatches(days: string, day: number): boolean {
  if (days === 'daily') return true;
  if (days === 'fri-sun') return [0, 5, 6].includes(day);
  const map: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  return days.split(',').some((d) => map[d.trim()] === day);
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
): LiveTrain[] {
  const day = now.getDay();
  const monthDay = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const mins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const out: LiveTrain[] = [];
  for (const r of railways) {
    if (r.closedMonthDays?.includes(monthDay)) continue;
    for (const j of r.journeys) {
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
      if (distanceKm > 50) continue;
      const bearing = (Math.atan2(b.lng - a.lng, b.lat - a.lat) * 180) / Math.PI;
      out.push({
        mode: r.name,
        label: 'Heritage train (estimated)',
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

export default function LiveTrains({ me }: { me?: Profile | null }) {
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);
  const [trains, setTrains] = useState<LiveTrain[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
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
      const headers: Record<string, string> = {};
      if (showAll) {
        const { data: sess } = await db().auth.getSession();
        if (sess.session) headers.authorization = `Bearer ${sess.session.access_token}`;
      }
      const res = await fetch(`/api/trains?lat=${pos.lat}&lng=${pos.lng}${showAll ? '&all=1' : ''}`, { headers });
      const data = (await res.json()) as { trains?: LiveTrain[]; error?: string; updatedAt?: string };
      if (!res.ok) throw new Error(data.error || 'Live train data is unavailable right now.');
      const live = data.trains ?? [];
      let estimated: LiveTrain[] = [];
      try {
        const hRes = await fetch(`/heritage.json?v=${Date.now()}`);
        if (hRes.ok) {
          const hData = (await hRes.json()) as { railways: HeritageRailway[] };
          estimated = estimatedHeritage(hData.railways, new Date(), pos);
        }
      } catch { /* heritage estimates are optional */ }
      // Heritage estimates (within 50 km) are additional to the 10 closest.
      setTrains(showAll ? [...live, ...estimated] : [...live.slice(0, 10), ...estimated]);
      setUpdatedAt(data.updatedAt ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live train data is unavailable right now.');
    } finally {
      setLoading(false);
    }
  }, [pos, showAll]);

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
          The 10 closest live trains to your GPS location — Metro & V/Line (VIC), Sydney Trains, TrainLink & Sydney Metro (NSW), Queensland Rail (QLD) Adelaide Metro trains & trams (SA) and Canberra Light Rail (ACT) — plus scheduled heritage trains within 50 km (estimated from timetables), refreshed every
          20 seconds. Heritage services can be cancelled for fire bans or extreme weather — check with the operator before heading out.
          Live data: Transport Victoria, Transport for NSW, Translink Queensland, Adelaide Metro and Transport Canberra open data.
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
          <span dangerouslySetInnerHTML={{ __html: trainIconSvg('Heritage', 36) }} /> Heritage (estimated, within 50 km)
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="row">
          <button type="button" className="btn btn-small" onClick={locate}>📍 Update my location</button>
          <button type="button" className="btn btn-small" onClick={() => void load()} disabled={loading || !pos}>
            {loading ? 'Loading…' : 'Refresh trains'}
          </button>
          {me?.is_admin && (
            <label className="muted small" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Admin: show all trains in all states ({trains.length} shown)
            </label>
          )}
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
