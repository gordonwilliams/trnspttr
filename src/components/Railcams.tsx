import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadRailcams, railcamCountry, railcamKey, type Railcam, type RailcamsData,
} from '../lib/railcams';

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

  if (!next && failures >= 3) {
    return (
      <div className="railcam-next muted small">
        🚂 Next train: live times unavailable right now — keep watching!
      </div>
    );
  }
  if (!next) {
    return <div className="railcam-next muted small">🚂 Next train: checking live trains…</div>;
  }
  if (next.length === 0) {
    return (
      <div className="railcam-next">
        🚂 <strong>Next train:</strong> none due past the camera in the next ~20 min
      </div>
    );
  }
  const [first, ...rest] = next;
  return (
    <div className="railcam-next">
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
