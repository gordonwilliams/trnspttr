import { useEffect, useState } from 'react';
import FreightIcon from './FreightIcon';
import BarrieVideo from './BarrieVideo';
import type { Profile } from '../lib/types';

interface HeritageItem { date: string; title: string; detail: string; url?: string }
interface FreightItem { title: string; detail: string; url?: string }
interface NewsData { updated: string; heritage: HeritageItem[]; freight: FreightItem[] }
interface UpdateDay { date: string; items: string[] }
interface UpdatesData { updated: string; updates: UpdateDay[] }

export default function News({ me }: { me: Profile }) {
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
          App updates and freight info, updated regularly. Heritage timetables now live on the Heritage tab.
          {data && <> · last updated {data.updated}</>}. Always confirm times with the operator before travelling.
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {!data && !error && <p className="muted">Loading news…</p>}
      </div>

      {new Date() < new Date('2027-01-02T00:00:00+11:00') && (
        <div className="card">
          <h3>🎄🚂 Christmas–New Year Spotter Challenge</h3>
          <p className="muted small" style={{ margin: '4px 0' }}>
            From Christmas Day to New Year's Day, can you spot one of each — anywhere in
            Australia? 🚆 a suburban set (Metro, Sydney Trains, Sydney Metro, Queensland Rail,
            Adelaide Metro, Transperth or Canberra Light Rail) · 🟣 a regional train (V/Line
            VLocity or NSW TrainLink) · 🚂 a heritage train (most heritage railways rest
            Christmas Day and are back Boxing Day — check the Heritage tab) · bonus: a freight
            train. The Live tab now tracks trains nationally to help you find them.
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Final two days! Tonight in Victoria, public transport is free from 6pm to
            6am with extra trains all night — and in Sydney, extra trains run near
            24 hours (normal Opal fares, and trains skip Circular Quay from 3pm).
            New Year's Day runs a Saturday/holiday timetable in most places, so check
            your local times. Tap 📷 Take photo and your pin drops on your spot
            automatically. Post your catches, like your favourites, and the most-liked
            becomes Sighting of the Week. Spot it. Snap it. Share it. 📸
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Heads-up: heritage highlights tonight include SteamRanger's New Year's Eve
            Express (7:30pm Goolwa → Victor Harbor) — see the Heritage tab and Live.
            Hot days and fire bans can still cancel heritage steam, so check the
            operator before travelling.
          </p>
        </div>
      )}

      {new Date() < new Date('2027-01-04T00:00:00+11:00') && (
        <div className="card">
          <h3>🚂 Heritage trains on Live this weekend</h3>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Saturday: Victorian Goldfields Railway runs its first school-holiday Saturday
            of the new timetable — Castlemaine 11:00 to Maldon (heritage diesel through
            January), Maldon–Muckleford return at 13:00, back from Maldon 14:45. Puffing
            Billy runs the full Belgrave–Gembrook line (11:00 out), Walhalla has its extra
            Saturday trains, and SteamRanger's six Cockle Trains each way continue at
            Goolwa–Victor Harbor.
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Sunday: Bellarine Railway's Swan Bay Express (10:30 Drysdale to Queenscliff,
            13:45 back) plus the midday Seaside Explorer, and SteamRanger's last
            six-train day before the normal three return Monday.
          </p>
          <p className="muted small" style={{ margin: '4px 0' }}>
            Heritage pins on Live are timetable estimates — confirm with the operator
            before travelling. Fire danger in Victoria's Central district is Moderate
            today with no Total Fire Ban, but conditions can change.
          </p>
        </div>
      )}

      <BarrieVideo me={me} />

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
                {day.items.map((item) => (
                  <li key={item}>
                    {item.split('\n').map((line, i) => (
                      <span key={i} className={i > 0 ? 'updates-sub' : undefined}>{line}</span>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {data && (
        <>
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
