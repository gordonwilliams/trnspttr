import { useEffect, useState } from 'react';

interface Railcam {
  name: string;
  location: string;
  state: string;
  lines: string;
  streamer: string;
  channelId: string;
  channelUrl: string;
  videoId: string;
  audio: boolean;
  notes: string;
}

interface RailcamsData {
  updated: string;
  cams: Railcam[];
}

function CamCard({ cam }: { cam: Railcam }) {
  const [playing, setPlaying] = useState(false);
  const [thumbOk, setThumbOk] = useState(true);
  const liveUrl = `https://www.youtube.com/channel/${cam.channelId}/live`;
  // Channel-based live embed: resolves to whatever the channel is streaming
  // now, so a stream restart (new video ID) does not break the player.
  const embedUrl =
    `https://www.youtube-nocookie.com/embed/live_stream?channel=${cam.channelId}` +
    '&autoplay=1&mute=1&playsinline=1&rel=0';

  return (
    <article className="card railcam-card">
      <h3>
        📹 {cam.name} <span className="pill pill-green">● Live</span>
      </h3>
      <p className="muted small">
        {cam.location} ({cam.state}) · {cam.lines}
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

export default function Railcams() {
  const [data, setData] = useState<RailcamsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/railcams.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(setData)
      .catch(() => setError('Railcams are unavailable right now.'));
  }, []);

  return (
    <section aria-label="Live railcams">
      <div className="card">
        <h2>📹 Live railcams</h2>
        <p className="muted small">
          Watch trains live from lineside cameras around Australia, streamed by fellow
          enthusiasts on YouTube. Tap a cam to start watching — nothing plays (or uses your
          data) until you do.
          {data && <> · list updated {data.updated}</>}
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Loading railcams…</p>}
      </div>

      {data?.cams.map((cam) => (
        <CamCard key={cam.channelId} cam={cam} />
      ))}

      <div className="card">
        <h3>Know a railcam?</h3>
        <p className="muted small">
          We are especially keen to add NSW and interstate cams. If you know a live Australian
          railcam on YouTube — or you run one — tell us in Chat and we will add it here with
          full credit to the streamer.
        </p>
      </div>
    </section>
  );
}
