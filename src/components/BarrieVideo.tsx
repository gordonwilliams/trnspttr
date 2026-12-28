import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import type { Profile } from '../lib/types';

interface BarrieVideoRow {
  video_id: string | null;
  url: string | null;
  title: string | null;
  author: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

export const BARRIE_USERNAME = 'barrie_campbel_tswb';

/** Extract an 11-char YouTube video ID from watch/youtu.be/shorts/live/embed URLs (or a bare ID). */
export function parseYouTubeId(input: string): string | null {
  const text = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\.|^m\./, '');
  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0] || '';
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  const v = url.searchParams.get('v');
  if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  const parts = url.pathname.split('/').filter(Boolean);
  if (['shorts', 'live', 'embed', 'v'].includes(parts[0]) && /^[A-Za-z0-9_-]{11}$/.test(parts[1] || '')) {
    return parts[1];
  }
  return null;
}

export default function BarrieVideo({ me }: { me: Profile }) {
  const [row, setRow] = useState<BarrieVideoRow | null>(null);
  const [playing, setPlaying] = useState(false);
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const canEdit = me.is_admin || me.username === BARRIE_USERNAME;

  useEffect(() => {
    let cancelled = false;
    db()
      .from('barrie_video')
      .select('video_id,url,title,author,updated_by,updated_at')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setRow(data as BarrieVideoRow);
      });
    return () => { cancelled = true; };
  }, []);

  async function submit() {
    setError(null);
    setSuccess(null);
    const videoId = parseYouTubeId(link);
    if (!videoId) {
      setError("That link looks broken — it doesn't look like a YouTube video link. Check it and try again; the current video hasn't changed.");
      return;
    }
    setBusy(true);
    try {
      // Validate BEFORE updating: broken/private/not-embeddable links never replace the current video.
      const check = await fetch(`/api/youtube-check?id=${encodeURIComponent(videoId)}`)
        .then((r) => r.json())
        .catch(() => null);
      if (!check || !check.ok) {
        setError(
          check?.reason === 'not-embeddable'
            ? "That link looks broken for embedding — YouTube says this video can't be embedded (embedding may be switched off). The current video hasn't changed."
            : "That link looks broken — YouTube couldn't find a playable video there. Check the link and try again; the current video hasn't changed.",
        );
        return;
      }
      const update = {
        video_id: videoId,
        url: `https://www.youtube.com/watch?v=${videoId}`,
        title: check.title as string,
        author: (check.author as string) || null,
        updated_by: me.username,
        updated_at: new Date().toISOString(),
      };
      const { error: dbError } = await db().from('barrie_video').upsert({ id: 1, ...update });
      if (dbError) {
        setError(`Couldn't save that video (${dbError.message}). The current video hasn't changed.`);
        return;
      }
      setRow(update);
      setPlaying(false);
      setLink('');
      setSuccess(`✅ Done — “${check.title}” is now the featured video.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h3>🎬 Train Spotting with Barrie</h3>
      {row?.video_id ? (
        <>
          {playing ? (
            <div className="railcam-player">
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${row.video_id}?autoplay=1&rel=0&playsinline=1`}
                title={row.title || 'Train Spotting with Barrie'}
                allow="accelerometer; autoplay; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
              />
            </div>
          ) : (
            <button type="button" className="railcam-thumb" onClick={() => setPlaying(true)} aria-label={`Watch ${row.title || "Barrie's latest video"}`}>
              <img src={`https://i.ytimg.com/vi/${row.video_id}/hqdefault.jpg`} alt="" loading="lazy" />
              <span className="railcam-watch">▶ Watch</span>
            </button>
          )}
          {row.title && <p style={{ margin: '8px 0 2px' }}><strong>{row.title}</strong></p>}
          <p className="muted small" style={{ margin: '2px 0' }}>
            {row.author ? `${row.author} · ` : ''}
            {row.updated_at && <>added {new Date(row.updated_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })}</>}
            {' · '}<a href={row.url || `https://www.youtube.com/watch?v=${row.video_id}`} target="_blank" rel="noreferrer">Watch on YouTube ↗</a>
          </p>
        </>
      ) : (
        <p className="muted">🚂 Barrie's latest video will appear here — check back soon!</p>
      )}
      <p style={{ margin: '10px 0 2px' }}>
        <a
          className="btn"
          href="https://youtube.com/@trainspottingwithbarrie"
          target="_blank"
          rel="noreferrer"
          style={{ display: 'inline-block', textDecoration: 'none' }}
        >
          ▶ Train Spotting with Barrie on YouTube ↗
        </a>
      </p>

      {canEdit && (
        <div style={{ marginTop: 12 }}>
          <label className="muted small" htmlFor="barrie-video-link">
            {me.username === BARRIE_USERNAME ? 'Barrie — paste the YouTube link to your latest video:' : 'Paste a YouTube link to update Barrie’s featured video:'}
          </label>
          <input
            id="barrie-video-link"
            type="text"
            inputMode="url"
            placeholder="https://www.youtube.com/watch?v=…"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !busy && link.trim()) submit(); }}
            style={{ width: '100%', marginTop: 6 }}
          />
          <button type="button" className="btn btn-primary" style={{ marginTop: 8 }} disabled={busy || !link.trim()} onClick={submit}>
            {busy ? 'Checking link…' : 'Submit video'}
          </button>
          {error && <div className="error" role="alert">{error}</div>}
          {success && <p className="muted small" role="status" style={{ marginTop: 8 }}>{success}</p>}
        </div>
      )}
    </div>
  );
}
