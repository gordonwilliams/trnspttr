import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadRailcams, railcamCountry, railcamKey, type Railcam, type RailcamsData,
} from '../lib/railcams';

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
