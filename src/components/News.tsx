import { useEffect, useState } from 'react';
import FreightIcon from './FreightIcon';

interface HeritageItem { date: string; title: string; detail: string; url?: string }
interface FreightItem { title: string; detail: string; url?: string }
interface NewsData { updated: string; heritage: HeritageItem[]; freight: FreightItem[] }
interface UpdateDay { date: string; items: string[] }
interface UpdatesData { updated: string; updates: UpdateDay[] }

export default function News() {
  const [data, setData] = useState<NewsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<UpdatesData | null>(null);

  useEffect(() => {
    fetch(`/news.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(setData)
      .catch(() => setError('News is unavailable right now.'));
    fetch(`/updates.json?v=${Date.now()}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then(setUpdates)
      .catch(() => setUpdates(null));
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


      {new Date() < new Date('2027-01-02T00:00:00+11:00') && (
        <div className="card">
          <h3>🎄🚂 Christmas–New Year Spotter Challenge</h3>
          <p className="muted small" style={{ margin: '4px 0' }}>
            From Christmas Day to New Year's Day, can you spot one of each? 🚆 a suburban set
            (Metro, Sydney Trains or Sydney Metro) · 🟣 a regional train (V/Line VLocity or NSW
            TrainLink) · 🚂 a heritage train (Puffing Billy and the NSW Rail Museum at Thirlmere
            both rest Christmas Day and are back Boxing Day) · bonus: a freight train.
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            In Victoria, Christmas Day travel is free (Sunday timetable), and Melbourne is forecast
            around 22°C and mostly fine for Christmas and Boxing Day — good spotting weather. Tap
            📷 Take photo and your pin drops on your spot automatically. Post your catches, like your
            favourites, and the most-liked becomes Sighting of the Week. Spot it. Snap it. Share it. 📸
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Heads-up: Tuesday 29 Dec is forecast around 36°C, so heritage steam may be cancelled for
            heat or a fire ban that day — check the operator before travelling.
          </p>
        </div>
      )}

      {updates && updates.updates.length > 0 && (
        <div className="card">
          <h3>✨ Recent app updates</h3>
          <p className="muted small">What's changed on TRNSPTTR in the last 7 days · updated {updates.updated}</p>
          {updates.updates.map((day) => (
            <div className="comment" key={day.date}>
              <div className="msg-head">
                <strong>{new Date(`${day.date}T00:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}</strong>
              </div>
              <ul className="updates-list">
                {day.items.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          ))}
        </div>
      )}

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
