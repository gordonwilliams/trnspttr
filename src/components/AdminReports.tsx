import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import type { Profile } from '../lib/types';

interface Stats {
  members: number;
  members7d: number;
  sightings: number;
  photos: number;
  videos: number;
  sightings7d: number;
  comments: number;
  chat: number;
  reportsPending: number;
  invitesUsed: number;
  invitesRemaining: number;
  emailOptIns: number;
  dmEnabled: number;
  topSpotters: { name: string; count: number }[];
  recentMembers: { name: string; username: string; joined: string }[];
}

export default function AdminReports({ profiles }: { profiles: Record<string, Profile> }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = db();
        const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        const count = async (table: string, build?: (q: any) => any) => {
          let q = supabase.from(table).select('*', { count: 'exact', head: true });
          if (build) q = build(q);
          const { count: c, error: err } = await q;
          if (err) throw err;
          return c ?? 0;
        };
        const [
          members, members7d, sightings, photos, videos, sightings7d,
          comments, chat, reportsPending, emailOptIns, dmEnabled,
        ] = await Promise.all([
          count('profiles'),
          count('profiles', (q) => q.gte('created_at', weekAgo)),
          count('sightings'),
          count('sightings', (q) => q.eq('media_type', 'photo')),
          count('sightings', (q) => q.eq('media_type', 'video')),
          count('sightings', (q) => q.gte('created_at', weekAgo)),
          count('comments'),
          count('chat_messages'),
          count('reports', (q) => q.eq('status', 'pending')),
          count('profiles', (q) => q.eq('email_notifications', true)),
          count('profiles', (q) => q.eq('dm_enabled', true)),
        ]);

        const { data: invites } = await supabase.from('invite_codes').select('uses, max_uses');
        const invitesUsed = (invites ?? []).reduce((a, i) => a + (i.uses as number), 0);
        const invitesRemaining = (invites ?? []).reduce(
          (a, i) => a + Math.max(0, (i.max_uses as number) - (i.uses as number)), 0,
        );

        const { data: sightingRows } = await supabase.from('sightings').select('user_id');
        const byUser = new Map<string, number>();
        for (const r of sightingRows ?? []) {
          byUser.set(r.user_id as string, (byUser.get(r.user_id as string) ?? 0) + 1);
        }
        const nameOf = (id: string) =>
          profiles[id]?.display_name || profiles[id]?.username || 'Unknown';
        const topSpotters = [...byUser.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([id, c]) => ({ name: nameOf(id), count: c }));

        const { data: recent } = await supabase
          .from('profiles')
          .select('display_name, username, created_at')
          .order('created_at', { ascending: false })
          .limit(5);
        const recentMembers = (recent ?? []).map((r) => ({
          name: (r.display_name as string) || (r.username as string),
          username: r.username as string,
          joined: new Date(r.created_at as string).toLocaleDateString('en-AU'),
        }));

        if (!cancelled) {
          setStats({
            members, members7d, sightings, photos, videos, sightings7d,
            comments, chat, reportsPending, invitesUsed, invitesRemaining,
            emailOptIns, dmEnabled, topSpotters, recentMembers,
          });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load reports.');
      }
    })();
    return () => { cancelled = true; };
  }, [profiles]);

  const tiles: [string, number | string][] = stats
    ? [
        ['👥 Members', stats.members],
        ['🆕 Joined (7 days)', stats.members7d],
        ['🚂 Sightings', stats.sightings],
        ['📸 Photos', stats.photos],
        ['🎬 Videos', stats.videos],
        ['📈 Sightings (7 days)', stats.sightings7d],
        ['💬 Comments', stats.comments],
        ['🗨️ Chat messages', stats.chat],
        ['📧 Email opt-ins', stats.emailOptIns],
        ['✉️ DMs enabled', stats.dmEnabled],
        ['🎟️ Invites used', stats.invitesUsed],
        ['🎟️ Invites remaining', stats.invitesRemaining],
        ['🚩 Reports pending', stats.reportsPending],
      ]
    : [];

  return (
    <div className="card">
      <h2>📊 Admin — reports</h2>
      {error && <div className="error" role="alert">{error}</div>}
      {!stats && !error && <p className="muted">Loading reports…</p>}
      {stats && (
        <>
          <div className="stat-grid">
            {tiles.map(([label, value]) => (
              <div className="stat-tile" key={label}>
                <div className="stat-value">{value}</div>
                <div className="muted small">{label}</div>
              </div>
            ))}
          </div>
          {stats.topSpotters.length > 0 && (
            <>
              <h3>🏆 Top spotters</h3>
              {stats.topSpotters.map((t, i) => (
                <div className="row-between" key={t.name}>
                  <span>{i + 1}. {t.name}</span>
                  <span className="pill pill-signal">{t.count} sighting{t.count === 1 ? '' : 's'}</span>
                </div>
              ))}
            </>
          )}
          {stats.recentMembers.length > 0 && (
            <>
              <h3>👋 Newest members</h3>
              {stats.recentMembers.map((m) => (
                <div className="row-between" key={m.username}>
                  <span>{m.name} <span className="muted small">@{m.username}</span></span>
                  <span className="muted small">{m.joined}</span>
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
