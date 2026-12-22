import { useEffect, useState } from 'react';
import FreightIcon from './FreightIcon';

interface HeritageItem { date: string; title: string; detail: string; url?: string }
interface FreightItem { title: string; detail: string; url?: string }
interface NewsData { updated: string; heritage: HeritageItem[]; freight: FreightItem[] }

export default function News() {
  const [data, setData] = useState<NewsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/news.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(setData)
      .catch(() => setError('News is unavailable right now.'));
  }, []);

  return (
    <section aria-label="Rail news">
      <div className="card">
        <h2>📰 Rail news</h2>
        <p className="muted small">
          Heritage tour dates and freight info, updated regularly
          {data && <> · last updated {data.updated}</>}. Always confirm times with the operator before travelling.
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Loading news…</p>}
      </div>

      {data && (
        <>
          <div className="card">
            <h3>🚂 Heritage tours &amp; steam specials</h3>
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

          <div className="card">
            <h3><FreightIcon size={34} /> Freight — scheduled paths &amp; info</h3>
            {data.freight.map((f) => (
              <div className="comment" key={f.title}>
                <strong>{f.title}</strong>
                <p className="muted small" style={{ margin: '4px 0' }}>{f.detail}</p>
                {f.url && (
                  <a href={f.url} target="_blank" rel="noreferrer">More info ↗</a>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
