import { useEffect, useState } from 'react';

interface HeritageItem { date: string; title: string; detail: string; url?: string }
interface NewsData { updated: string; heritage: HeritageItem[] }

export default function Heritage() {
  const [data, setData] = useState<NewsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/news.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(setData)
      .catch(() => setError('Heritage timetables are unavailable right now.'));
  }, []);

  return (
    <section aria-label="Heritage timetables">
      <div className="card">
        <h2>🚂 Heritage timetables</h2>
        <p className="muted small">
          Heritage railways, tour dates and steam specials around Australia, updated regularly
          {data && <> · last updated {data.updated}</>}. Always confirm times with the operator
          before travelling — fire bans and extreme weather can cancel steam.
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Loading heritage timetables…</p>}
      </div>
      {data && (
        <div className="card">
          {data.heritage.map((h) => (
            <div className="comment" key={h.title}>
              <div className="msg-head">
                <strong>{h.title}</strong>
                <span className="pill pill-signal">{h.date}</span>
              </div>
              <p className="muted small" style={{ margin: '4px 0' }}>{h.detail}</p>
              {h.url && (
                <a href={h.url} target="_blank" rel="noreferrer">Dates, times &amp; bookings ↗</a>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
