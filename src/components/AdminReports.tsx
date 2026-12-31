import { Fragment, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import type { Profile } from '../lib/types';

/** Shape returned by the public.storage_usage() RPC (aggregates only). */
interface StorageUsage {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
  percent: number;
  objectCount: number;
  unknownSizeCount: number;
  photoBytes: number;
  videoBytes: number;
  otherBytes: number;
  photoCount: number;
  videoCount: number;
  otherCount: number;
  avgVideoBytes: number;
  maxVideoBytes: number;
}

const STORAGE_LIMIT_BYTES = 1073741824; // 1 GB free-tier allowance
const ASSUMED_VIDEO_BYTES = 25 * 1024 * 1024;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function asNumber(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : (value as number);
  return Number.isFinite(n) ? n : 0;
}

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
  approved: number; pending: number; rejected: number;
  joinedToday: number; joined30d: number;
  sightingsToday: number; sightings30d: number; freightSightings: number;
  comments7d: number; chat7d: number; sightingLikes: number; commentLikes: number;
  directMessages: number; notifications: number;
  phoneOptIns: number; tagOptIns: number; freightAlerts: number; pushDevices: number;
  withAvatar: number; supporters: number; contributors: number;
  gameScores: number; gamePlayers: number; notes: number;
  deletions: number; deletions30d: number;
  topSpotters: { name: string; count: number }[];
  recentMembers: { name: string; username: string; joined: string }[];
}

export default function AdminReports({ profiles }: { profiles: Record<string, Profile> }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [storage, setStorage] = useState<StorageUsage | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = db();
      // Storage meter is best-effort and loads in parallel: if the RPC is
      // not applied yet (or refuses), show a small note and still load
      // the other stats.
      void (async () => {
      try {
        const { data, error: rpcError } = await supabase.rpc('storage_usage');
        if (rpcError || !data || typeof data !== 'object') throw rpcError ?? new Error('no data');
        const d = data as Record<string, unknown>;
        const usedBytes = asNumber(d.usedBytes);
        const limitBytes = asNumber(d.limitBytes) || STORAGE_LIMIT_BYTES;
        if (!cancelled) {
          setStorage({
            usedBytes,
            limitBytes,
            remainingBytes: Math.max(0, limitBytes - usedBytes),
            percent: limitBytes > 0 ? (usedBytes / limitBytes) * 100 : 0,
            objectCount: asNumber(d.objectCount),
            unknownSizeCount: asNumber(d.unknownSizeCount),
            photoBytes: asNumber(d.photoBytes),
            videoBytes: asNumber(d.videoBytes),
            otherBytes: asNumber(d.otherBytes),
            photoCount: asNumber(d.photoCount),
            videoCount: asNumber(d.videoCount),
            otherCount: asNumber(d.otherCount),
            avgVideoBytes: asNumber(d.avgVideoBytes),
            maxVideoBytes: asNumber(d.maxVideoBytes),
          });
        }
      } catch {
        if (!cancelled) setStorageUnavailable(true);
      }
      })();
      try {
        const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();
        const monthAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
        const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
        const today = todayStart.toISOString();
        const count = async (table: string, build?: (q: any) => any) => {
          let q = supabase.from(table).select('*', { count: 'exact', head: true });
          if (build) q = build(q);
          const { count: c, error: err } = await q;
          if (err) throw err;
          return c ?? 0;
        };
        const safe = async (table: string, build?: (q: any) => any) => {
          try { return await count(table, build); } catch { return 0; }
        };
        const [
          members, members7d, sightings, photos, videos, sightings7d,
          comments, chat, reportsPending, emailOptIns, dmEnabled,
          approved, pending, rejected, joinedToday, joined30d,
          sightingsToday, sightings30d, freightSightings,
          comments7d, chat7d, sightingLikes, commentLikes,
          directMessages, notifications,
          phoneOptIns, tagOptIns, freightAlerts, pushDevices,
          withAvatar, supporters, contributors, gameScores, notes,
          deletions, deletions30d,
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
          safe('profiles', (q) => q.eq('approval_status', 'approved')),
          safe('profiles', (q) => q.eq('approval_status', 'pending')),
          safe('profiles', (q) => q.eq('approval_status', 'rejected')),
          safe('profiles', (q) => q.gte('created_at', today)),
          safe('profiles', (q) => q.gte('created_at', monthAgo)),
          safe('sightings', (q) => q.gte('created_at', today)),
          safe('sightings', (q) => q.gte('created_at', monthAgo)),
          safe('sightings', (q) => q.eq('category', 'freight')),
          safe('comments', (q) => q.gte('created_at', weekAgo)),
          safe('chat_messages', (q) => q.gte('created_at', weekAgo)),
          safe('sighting_likes'),
          safe('comment_likes'),
          safe('direct_messages'),
          safe('notifications'),
          safe('profiles', (q) => q.eq('phone_notifications', true)),
          safe('profiles', (q) => q.eq('allow_tags', true)),
          safe('profiles', (q) => q.eq('freight_alerts', true)),
          safe('push_subscriptions'),
          safe('profiles', (q) => q.not('avatar_url', 'is', null)),
          safe('profiles', (q) => q.eq('account_type', 'supporter')),
          safe('profiles', (q) => q.eq('account_type', 'contributor')),
          safe('game_scores'),
          safe('user_notes'),
          safe('account_deletions'),
          safe('account_deletions', (q) => q.gte('deleted_at', monthAgo)),
        ]);
        const { data: gameRows } = await supabase.from('game_scores').select('user_id');
        const gamePlayers = new Set((gameRows ?? []).map((r) => r.user_id)).size;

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
            approved, pending, rejected, joinedToday, joined30d,
            sightingsToday, sightings30d, freightSightings,
            comments7d, chat7d, sightingLikes, commentLikes,
            directMessages, notifications,
            phoneOptIns, tagOptIns, freightAlerts, pushDevices,
            withAvatar, supporters, contributors, gameScores, gamePlayers, notes,
            deletions, deletions30d,
          });
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load reports.');
      }
    })();
    return () => { cancelled = true; };
  }, [profiles]);

  const sections: [string, [string, number][]][] = stats
    ? [
        ['Members', [
          ['Total members', stats.members],
          ['Approved', stats.approved],
          ['Pending approvals', stats.pending],
          ['Rejected', stats.rejected],
          ['Joined today', stats.joinedToday],
          ['Joined (7 days)', stats.members7d],
          ['Joined (30 days)', stats.joined30d],
          ['With profile picture', stats.withAvatar],
          ['Supporters', stats.supporters],
          ['Contributors', stats.contributors],
        ]],
        ['Sightings', [
          ['Total sightings', stats.sightings],
          ['Photos', stats.photos],
          ['Videos', stats.videos],
          ['Freight sightings', stats.freightSightings],
          ['Sightings today', stats.sightingsToday],
          ['Sightings (7 days)', stats.sightings7d],
          ['Sightings (30 days)', stats.sightings30d],
          ['Sighting likes', stats.sightingLikes],
        ]],
        ['Community', [
          ['Comments', stats.comments],
          ['Comments (7 days)', stats.comments7d],
          ['Comment likes', stats.commentLikes],
          ['Chat messages', stats.chat],
          ['Chat messages (7 days)', stats.chat7d],
          ['Direct messages', stats.directMessages],
          ['Notifications sent', stats.notifications],
          ['Private notes', stats.notes],
          ['Game scores', stats.gameScores],
          ['Members on game boards', stats.gamePlayers],
        ]],
        ['Opt-ins', [
          ['Phone notifications', stats.phoneOptIns],
          ['Phones registered for push', stats.pushDevices],
          ['Notify me when tagged', stats.tagOptIns],
          ['Email opt-ins', stats.emailOptIns],
          ['DMs enabled', stats.dmEnabled],
          ['Freight alerts', stats.freightAlerts],
        ]],
        ['Admin', [
          ['Invites used', stats.invitesUsed],
          ['Invites remaining', stats.invitesRemaining],
          ['Reports pending', stats.reportsPending],
          ['Accounts deleted', stats.deletions],
          ['Deleted (30 days)', stats.deletions30d],
        ]],
      ]
    : [];

  return (
    <div className="card">
      <h2>📊 Admin — reports</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <h3>🗄️ Storage</h3>
      {storageUnavailable && !storage && (
        <p className="muted small">Storage meter unavailable.</p>
      )}
      {!storage && !storageUnavailable && <p className="muted small">Loading storage…</p>}
      {storage && (() => {
        const pct = Math.min(100, Math.max(0, storage.percent));
        const level =
          storage.percent >= 95 ? 'critical'
          : storage.percent >= 85 ? 'high'
          : storage.percent >= 70 ? 'warn'
          : 'ok';
        const hasVideos = storage.videoCount > 0 && storage.avgVideoBytes > 0;
        const perVideo = hasVideos ? storage.avgVideoBytes : ASSUMED_VIDEO_BYTES;
        const moreVideos = Math.floor(storage.remainingBytes / perVideo);
        return (
          <div className="storage-meter">
            <div className="row-between">
              <span>
                <strong>{formatBytes(storage.usedBytes)}</strong> of{' '}
                {formatBytes(storage.limitBytes)} used
              </span>
              <span className="pill pill-signal">{storage.percent.toFixed(1)}%</span>
            </div>
            <div
              className="storage-bar"
              role="progressbar"
              aria-label="Storage used"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
            >
              <div
                className={`storage-bar-fill storage-bar-${level}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="muted small">
              {formatBytes(storage.remainingBytes)} remaining ·{' '}
              {storage.objectCount.toLocaleString('en-AU')} stored file
              {storage.objectCount === 1 ? '' : 's'}
              {storage.unknownSizeCount > 0 &&
                ` · ${storage.unknownSizeCount.toLocaleString('en-AU')} with unknown size (counted as 0)`}
            </p>
            <div className="row-between">
              <span>📸 Photos</span>
              <span className="muted small">
                {formatBytes(storage.photoBytes)} · {storage.photoCount.toLocaleString('en-AU')}
              </span>
            </div>
            <div className="row-between">
              <span>🎬 Videos</span>
              <span className="muted small">
                {formatBytes(storage.videoBytes)} · {storage.videoCount.toLocaleString('en-AU')}
              </span>
            </div>
            {(storage.otherCount > 0 || storage.otherBytes > 0) && (
              <div className="row-between">
                <span>📦 Other</span>
                <span className="muted small">
                  {formatBytes(storage.otherBytes)} · {storage.otherCount.toLocaleString('en-AU')}
                </span>
              </div>
            )}
            <p className="muted small">
              {hasVideos ? (
                <>
                  Average video {formatBytes(storage.avgVideoBytes)}
                  {storage.maxVideoBytes > 0 &&
                    ` (largest ${formatBytes(storage.maxVideoBytes)})`}
                  {' '}— room for about {moreVideos.toLocaleString('en-AU')} more
                  video{moreVideos === 1 ? '' : 's'} at that size.
                </>
              ) : (
                <>
                  No videos stored yet — room for about{' '}
                  {moreVideos.toLocaleString('en-AU')} more videos, assuming{' '}
                  {formatBytes(ASSUMED_VIDEO_BYTES)} each.
                </>
              )}
            </p>
            {storage.percent >= 85 && (
              <p className="error" role="alert">
                ⚠️ Storage is {storage.percent.toFixed(1)}% full — time to plan
                an upgrade or a clean-up before uploads start failing.
              </p>
            )}
          </div>
        );
      })()}
      {!stats && !error && <p className="muted">Loading reports…</p>}
      {stats && (
        <>
          <table className="stats-table">
            <tbody>
              {sections.map(([title, rows]) => (
                <Fragment key={title}>
                  <tr className="stats-section"><th colSpan={2}>{title}</th></tr>
                  {rows.map(([label, value]) => (
                    <tr key={label}><td>{label}</td><td className="stats-num">{value.toLocaleString('en-AU')}</td></tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>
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
