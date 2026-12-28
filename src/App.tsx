import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { db, isConfigured } from './lib/supabase';
import {
  formatDateTime, profileName,
  type Profile, type ProfileMap, type Sighting,
} from './lib/types';
import Auth from './components/Auth';
import Avatar from './components/Avatar';
import Chat from './components/Chat';
import DirectMessages from './components/DirectMessages';
import InstallPrompt from './components/InstallPrompt';
import LiveTrains from './components/LiveTrains';
import LikeButton from './components/LikeButton';
import Notifications from './components/Notifications';
import News from './components/News';
import Games from './components/Games';
import Heritage from './components/Heritage';
import Notes from './components/Notes';
import FreightIcon from './components/FreightIcon';
import Legal, { type LegalPage } from './components/Legal';
import MapView from './components/MapView';
import ProfilePanel from './components/ProfilePanel';
import Railcams from './components/Railcams';
import PhotoViewer from './components/PhotoViewer';
import SightingDetail from './components/SightingDetail';
import SightingForm from './components/SightingForm';

type Tab = 'map' | 'feed' | 'upload' | 'live' | 'news' | 'games' | 'heritage' | 'notes' | 'chat' | 'messages' | 'profile' | 'railcams';
type ReportTarget = { type: 'sighting' | 'comment' | 'chat_message'; id: string } | null;

function SetupScreen() {
  return (
    <main className="app">
      <header className="topbar">
        <div>
          <div className="wordmark"><span>TRN</span>SPTTR</div>
          <div className="tagline">Train Spotter</div>
        </div>
      </header>
      <section className="card">
        <h2>🚧 Almost ready — one setup step left</h2>
        <p>
          This copy of TRNSPTTR is not connected to its Supabase project yet, so logins,
          uploads and chat are switched off. That is expected before deployment.
        </p>
        <p>To connect it, set these two environment variables (see <code>.env.example</code> and the README):</p>
        <ul>
          <li><code>VITE_SUPABASE_URL</code> — your Supabase project URL</li>
          <li><code>VITE_SUPABASE_ANON_KEY</code> — the anon / publishable key</li>
        </ul>
        <p className="muted">
          Never use the service-role key or database password in this app. Then rebuild/redeploy
          (locally: restart <code>npm run dev</code>).
        </p>
      </section>
    </main>
  );
}

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profiles, setProfiles] = useState<ProfileMap>({});
  const [sightings, setSightings] = useState<Sighting[]>([]);
  const [sightingsLoaded, setSightingsLoaded] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('map');
  const [railcamFocus, setRailcamFocus] = useState<string | null>(null);
  const openRailcam = (channelId: string) => {
    setRailcamFocus(channelId);
    setSelectedId(null);
    setTab('railcams');
  };
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const match = window.location.pathname.match(/^\/s\/([0-9a-f-]{36})$/i);
    return match ? match[1] : null;
  });
  const [editing, setEditing] = useState<Sighting | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'passenger' | 'freight' | 'heritage' | 'other'>('all');
  const [sort, setSort] = useState<'newest' | 'spotted' | 'mine'>('newest');
  const [legal, setLegal] = useState<LegalPage | null>(null);
  const [reportTarget, setReportTarget] = useState<ReportTarget>(null);
  const [reportReason, setReportReason] = useState('');
  const [reportNotice, setReportNotice] = useState<string | null>(null);
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({});
  const [commentCounts, setCommentCounts] = useState<Record<string, number>>({});
  const [latestComment, setLatestComment] = useState<Record<string, { at: string; userId: string }>>({});
  const [commentReads, setCommentReads] = useState<Record<string, string>>({});
  const [myLikes, setMyLikes] = useState<Set<string>>(new Set());

  // ---- auth session
  useEffect(() => {
    if (!isConfigured) return;
    const supabase = db();
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setAuthLoading(false);
      if (!next) {
        setProfile(null);
        setSightings([]);
        setSightingsLoaded(false);
        setSelectedId(null);
        setTab('map');
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const refreshProfiles = useCallback(async () => {
    const supabase = db();
    const { data } = await supabase.from('profiles').select('*');
    if (data) {
      const rows = data as Profile[];
      const paths = rows.map((p) => p.avatar_url).filter((p): p is string => Boolean(p));
      if (paths.length > 0) {
        const { data: signed } = await supabase.storage
          .from('sighting-photos')
          .createSignedUrls(paths, 3600);
        const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
        for (const p of rows) {
          if (p.avatar_url) p.avatarUrl = byPath.get(p.avatar_url) ?? undefined;
        }
      }
      const map: ProfileMap = {};
      for (const p of rows) map[p.id] = p;
      setProfiles(map);
    }
  }, []);

  const loadSightings = useCallback(async () => {
    const supabase = db();
    const { data, error } = await supabase
      .from('sightings')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(500);
    if (error) {
      setDataError(error.message);
      setSightingsLoaded(true); // let the map fit railcams at least
      return;
    }
    const rows = (data ?? []) as Sighting[];
    if (rows.length > 0) {
      const { data: signed } = await supabase.storage
        .from('sighting-photos')
        .createSignedUrls(rows.map((r) => r.photo_path), 3600);
      const byPath = new Map((signed ?? []).map((s) => [s.path, s.signedUrl]));
      for (const r of rows) r.photoUrl = byPath.get(r.photo_path) ?? undefined;
    }
    setSightings(rows);
    setSightingsLoaded(true);
    setDataError(null);
  }, []);

  // ---- my profile
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    setProfileLoading(true);
    (async () => {
      const { data } = await db()
        .from('profiles')
        .select('*')
        .eq('id', session.user.id)
        .maybeSingle();
      if (cancelled) return;
      setProfile((data as Profile | null) ?? null);
      setProfileLoading(false);
      await refreshProfiles();
      await loadSightings();
      const [{ data: likes }, { data: commentRows }, { data: readRows }] = await Promise.all([
        db().from('sighting_likes').select('sighting_id, user_id'),
        db().from('comments').select('sighting_id, user_id, created_at')
          .order('created_at', { ascending: false }),
        db().from('comment_reads').select('sighting_id, last_read_at'),
      ]);
      const cCounts: Record<string, number> = {};
      const latest: Record<string, { at: string; userId: string }> = {};
      for (const c of commentRows ?? []) {
        const sid = c.sighting_id as string;
        cCounts[sid] = (cCounts[sid] ?? 0) + 1;
        if (!latest[sid]) latest[sid] = { at: c.created_at as string, userId: c.user_id as string };
      }
      const reads: Record<string, string> = {};
      for (const r of readRows ?? []) reads[r.sighting_id as string] = r.last_read_at as string;
      if (!cancelled) { setCommentCounts(cCounts); setLatestComment(latest); setCommentReads(reads); }
      const counts: Record<string, number> = {};
      const mine = new Set<string>();
      for (const l of likes ?? []) {
        counts[l.sighting_id as string] = (counts[l.sighting_id as string] ?? 0) + 1;
        if (l.user_id === session.user.id) mine.add(l.sighting_id as string);
      }
      if (!cancelled) { setLikeCounts(counts); setMyLikes(mine); }
    })();
    return () => { cancelled = true; };
  }, [session, refreshProfiles, loadSightings]);

  // Keep the address bar shareable: /s/<id> while viewing a sighting.
  useEffect(() => {
    const path = selectedId ? `/s/${selectedId}` : '/';
    if (window.location.pathname !== path) {
      window.history.replaceState(null, '', path);
    }
  }, [selectedId]);

  // Live comment counts / unread state while browsing.
  useEffect(() => {
    if (!profile) return;
    const channel = db()
      .channel('comments-feed')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'comments' },
        (payload) => {
          const c = payload.new as { sighting_id: string; user_id: string; created_at: string };
          setLatestComment((prev) => ({ ...prev, [c.sighting_id]: { at: c.created_at, userId: c.user_id } }));
          // Own comments already counted via the detail callback.
          if (c.user_id !== profile.id) {
            setCommentCounts((prev) => ({ ...prev, [c.sighting_id]: (prev[c.sighting_id] ?? 0) + 1 }));
          }
        },
      )
      .subscribe();
    return () => { void db().removeChannel(channel); };
  }, [profile]);

  // Opening a sighting marks its comments read (and keeps them read
  // while new ones arrive on screen).
  useEffect(() => {
    if (!profile || !selectedId) return;
    const now = new Date().toISOString();
    setCommentReads((prev) => (prev[selectedId] && prev[selectedId] >= now ? prev : { ...prev, [selectedId]: now }));
    void db().from('comment_reads').upsert(
      { user_id: profile.id, sighting_id: selectedId, last_read_at: now },
      { onConflict: 'user_id,sighting_id' },
    );
  }, [profile, selectedId, latestComment]);

  const unreadComments = useMemo(() => {
    const map: Record<string, boolean> = {};
    if (!profile) return map;
    for (const [sid, latest] of Object.entries(latestComment)) {
      if (latest.userId === profile.id) continue;
      const readAt = commentReads[sid];
      if (!readAt || latest.at > readAt) map[sid] = true;
    }
    return map;
  }, [profile, latestComment, commentReads]);

  const selected = useMemo(
    () => sightings.find((s) => s.id === selectedId) ?? null,
    [sightings, selectedId],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byOwner = sort === 'mine' && profile
      ? sightings.filter((s) => s.user_id === profile.id)
      : sightings;
    const byCategory = categoryFilter === 'all'
      ? byOwner
      : byOwner.filter((s) => (s.category ?? 'passenger') === categoryFilter);
    const rows = q
      ? byCategory.filter((s) =>
          [s.title, s.description, s.loco, s.location_name, profileName(profiles, s.user_id)]
            .join(' ')
            .toLowerCase()
            .includes(q),
        )
      : [...byCategory];
    rows.sort((a, b) =>
      sort === 'spotted'
        ? b.spotted_at.localeCompare(a.spotted_at)
        : b.created_at.localeCompare(a.created_at),
    );
    return rows;
  }, [sightings, search, sort, profiles, categoryFilter, profile]);

  // Map tab "Latest sightings" always shows everyone's newest, regardless
  // of the Sightings tab filter.
  const latestSightings = useMemo(
    () => [...sightings].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6),
    [sightings],
  );

  async function submitReport(e: FormEvent) {
    e.preventDefault();
    if (!reportTarget || !profile) return;
    const { error } = await db().from('reports').insert({
      reporter_id: profile.id,
      content_type: reportTarget.type,
      content_id: reportTarget.id,
      reason: reportReason.trim().slice(0, 500),
    });
    if (error) setDataError(error.message);
    else setReportNotice('Thanks — your report has been sent to the admin.');
    setReportTarget(null);
    setReportReason('');
  }

  if (!isConfigured) return <SetupScreen />;

  const handleCommentCountChange = useCallback((sightingId: string, delta: number) => {
    setCommentCounts((prev) => ({
      ...prev,
      [sightingId]: Math.max(0, (prev[sightingId] ?? 0) + delta),
    }));
  }, []);

  const handleLikeChange = useCallback((sightingId: string, liked: boolean) => {
    setMyLikes((prev) => {
      const next = new Set(prev);
      if (liked) next.add(sightingId); else next.delete(sightingId);
      return next;
    });
    setLikeCounts((prev) => ({
      ...prev,
      [sightingId]: Math.max(0, (prev[sightingId] ?? 0) + (liked ? 1 : -1)),
    }));
  }, []);

  const binoculars = (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <path d="M7 4v3M17 4v3M5.5 4h3M15.5 4h3" />
      <path d="M6 7h4l.7 6.2a3.4 3.4 0 1 1-5.4 0L6 7Z" />
      <path d="M14 7h4l.7 6.2a3.4 3.4 0 1 1-5.4 0L14 7Z" />
      <path d="M10.2 9.5h3.6" />
      <circle cx="8" cy="16.6" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="16" cy="16.6" r="1.15" fill="currentColor" stroke="none" />
    </svg>
  );
  const tabs: { id: Tab; label: string; icon: ReactNode }[] = [
    { id: 'map', label: 'Map', icon: '🗺️' },
    { id: 'feed', label: 'Sightings', icon: binoculars },
    { id: 'upload', label: 'Upload', icon: '📸' },
    { id: 'live', label: 'Live', icon: '📡' },
    { id: 'news', label: 'News', icon: '📰' },
    { id: 'games', label: 'Games', icon: '🎮' },
    { id: 'heritage', label: 'Heritage', icon: '🚂' },
    { id: 'notes', label: 'Notes', icon: '📝' },
    { id: 'chat', label: 'Chat', icon: '💬' },
    { id: 'messages', label: 'Messages', icon: '✉️' },
    { id: 'railcams', label: 'Railcams', icon: '📹' },
    { id: 'profile', label: 'Profile', icon: '👤' },
  ];

  return (
    <main className="app">
      <header className="topbar">
        <div>
          <div className="wordmark"><span>TRN</span>SPTTR</div>
          <div className="tagline">Train Spotter</div>
        </div>
        {profile && (
          <Notifications
            meId={profile.id}
            onOpenSighting={(id) => setSelectedId(id)}
            onOpenMessages={() => { setTab('messages'); setSelectedId(null); }}
          />
        )}
        {profile && (
          <div className="who">
            G’day, <strong>{profile.display_name || profile.username}</strong>
            {profile.is_admin && <><br /><span className="pill pill-signal">Admin</span></>}
          </div>
        )}
      </header>

      <InstallPrompt />
      {dataError && <div className="error" role="alert">{dataError}</div>}
      {reportNotice && <div className="notice" role="status">{reportNotice}</div>}

      {authLoading || (session && profileLoading) ? (
        <section className="card"><p className="muted">Loading TRNSPTTR…</p></section>
      ) : !session ? (
        <>
          <section className="card">
            <h2>Share the trains you spot 🚂</h2>
            <p className="muted">
              Post train photos with descriptions, see every sighting on the map, and chat with
              fellow spotters. Invite-only for now — ask a member for a code.
            </p>
          </section>
          <Auth />
        </>
      ) : !profile ? (
        <CompleteProfile
          userId={session.user.id}
          onDone={(p) => { setProfile(p); void refreshProfiles(); void loadSightings(); }}
        />
      ) : editing ? (
        <SightingForm
          me={profile}
          editing={editing}
          onCancel={() => setEditing(null)}
          onDone={async (id) => { setEditing(null); await loadSightings(); setSelectedId(id); }}
        />
      ) : selected ? (
        <SightingDetail
          sighting={selected}
          me={profile}
          likeCount={likeCounts[selected.id] ?? 0}
          liked={myLikes.has(selected.id)}
          onLikeChange={handleLikeChange}
          onCommentCountChange={handleCommentCountChange}
          profiles={profiles}
          onBack={() => setSelectedId(null)}
          onEdit={(s) => setEditing(s)}
          onDeleted={async () => { setSelectedId(null); await loadSightings(); }}
          onReport={(type, id) => setReportTarget({ type, id })}
        />
      ) : (
        <>
          {tab === 'map' && (
            <section aria-label="Sightings map">
              <MapView sightings={sightings} sightingsLoaded={sightingsLoaded} onSelect={(s) => setSelectedId(s.id)} onWatchRailcam={openRailcam} />
              <p className="muted small">
                {sightings.length === 0
                  ? 'No sightings yet — be the first to drop a pin from the Upload tab.'
                  : `${sightings.length} sighting${sightings.length === 1 ? '' : 's'} on the map. Tap a pin for details. Green pins are approximate locations.`}
              </p>
              <RecentList sightings={latestSightings} profiles={profiles} onSelect={setSelectedId} meId={profile.id} likeCounts={likeCounts} commentCounts={commentCounts} unreadComments={unreadComments} myLikes={myLikes} onLikeChange={handleLikeChange} />
            </section>
          )}

          {tab === 'feed' && (
            <section aria-label="Sightings feed">
              <div className="card">
                <label className="field" style={{ margin: 0 }}>
                  Search sightings
                  <div className="row" role="group" aria-label="Filter by category" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
                    {([['all', 'All'], ['passenger', '🚆 Passenger'], ['freight', 'Freight'], ['heritage', '🚂 Heritage']] as const).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`btn btn-small${categoryFilter === id ? ' btn-primary' : ''}`}
                        onClick={() => setCategoryFilter(id)}
                      >
                        {id === 'freight' && <><FreightIcon size={26} /> </>}{label}
                      </button>
                    ))}
                  </div>
                  <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Loco, place, title, spotter…" />
                </label>
                <div className="toggle-row" role="group" aria-label="Sort sightings">
                  <button type="button" className="btn btn-small" aria-pressed={sort === 'newest'} onClick={() => setSort('newest')}>Newest posted</button>
                  <button type="button" className="btn btn-small" aria-pressed={sort === 'spotted'} onClick={() => setSort('spotted')}>Recently spotted</button>
                  <button type="button" className="btn btn-small" aria-pressed={sort === 'mine'} onClick={() => setSort('mine')}>My posts</button>
                </div>
              </div>
              {filtered.length === 0 ? (
                <div className="card empty"><span className="big">🛤️</span>
                  {sightings.length === 0 ? 'No sightings yet. Post the first one!' : sort === 'mine' && !sightings.some((s) => s.user_id === profile.id) ? "You haven't posted any sightings yet — head to the Upload tab!" : 'Nothing matches that search.'}
                </div>
              ) : (
                <div className="feed">
                  {filtered.map((s) => (
                    <SightingCard key={s.id} sighting={s} profiles={profiles} onSelect={setSelectedId} meId={profile.id} likeCount={likeCounts[s.id] ?? 0} commentCount={commentCounts[s.id] ?? 0} unreadComments={!!unreadComments[s.id]} liked={myLikes.has(s.id)} onLikeChange={handleLikeChange} />
                  ))}
                </div>
              )}
            </section>
          )}

          {tab === 'upload' && (
            <SightingForm
              me={profile}
              onDone={async (id) => { await loadSightings(); setTab('feed'); setSelectedId(id); }}
            />
          )}

          {tab === 'live' && <LiveTrains onWatchRailcam={openRailcam} />}
          {tab === 'news' && <News />}
          {tab === 'games' && <Games me={profile} profiles={profiles} />}
          {tab === 'heritage' && <Heritage />}
          {tab === 'notes' && <Notes me={profile} />}

          {tab === 'chat' && (
            <Chat
              me={profile}
              profiles={profiles}
              refreshProfiles={() => void refreshProfiles()}
              onReport={(type, id) => setReportTarget({ type, id })}
            />
          )}

          {tab === 'messages' && (
            <DirectMessages
              me={profile}
              profiles={profiles}
              refreshProfiles={() => void refreshProfiles()}
            />
          )}

          {tab === 'railcams' && <Railcams focusChannelId={railcamFocus} />}

          {tab === 'profile' && (
            <ProfilePanel
              me={profile}
              profiles={profiles}
              mySightingCount={sightings.filter((s) => s.user_id === profile.id).length}
              onProfileUpdated={(p) => { setProfile(p); void refreshProfiles(); }}
            />
          )}
        </>
      )}

      <footer className="footer-links">
        <button type="button" onClick={() => setLegal('rules')}>Community rules</button>
        <button type="button" onClick={() => setLegal('privacy')}>Privacy</button>
        <button type="button" onClick={() => setLegal('terms')}>Terms</button>
      </footer>

      {profile && (
        <nav className="bottomnav" aria-label="Main">
          <div className="bottomnav-inner">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={!selected && !editing && tab === t.id ? 'page' : undefined}
                onClick={() => { setTab(t.id); setSelectedId(null); setEditing(null); if (t.id !== 'railcams') setRailcamFocus(null); }}
              >
                <span className="ico" aria-hidden="true">{t.icon}</span>
                {t.label}
              </button>
            ))}
          </div>
        </nav>
      )}

      {legal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal">
            <Legal page={legal} />
            <button type="button" className="btn btn-primary btn-block" onClick={() => setLegal(null)}>Close</button>
          </div>
        </div>
      )}

      {reportTarget && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Report content">
          <form className="modal" onSubmit={submitReport}>
            <h2>Report this {reportTarget.type.replace('_', ' ')}</h2>
            <p className="muted small">Tell the admin what is wrong. They will take a look.</p>
            <label className="field">
              Reason
              <textarea required maxLength={500} value={reportReason} onChange={(e) => setReportReason(e.target.value)} placeholder="e.g. Photo taken from inside the rail corridor" />
            </label>
            <div className="row">
              <button type="submit" className="btn btn-primary" disabled={!reportReason.trim()}>Send report</button>
              <button type="button" className="btn btn-ghost" onClick={() => setReportTarget(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

function SightingCard({
  sighting, profiles, onSelect, meId, likeCount, commentCount, unreadComments, liked, onLikeChange,
}: {
  sighting: Sighting;
  profiles: ProfileMap;
  onSelect: (id: string) => void;
  meId: string;
  likeCount: number;
  commentCount: number;
  unreadComments: boolean;
  liked: boolean;
  onLikeChange: (sightingId: string, liked: boolean) => void;
}) {
  const [viewing, setViewing] = useState(false);
  return (
    <article className="card sighting-card" onClick={() => onSelect(sighting.id)}>
      <div className="sighting-media">
        {sighting.photoUrl && sighting.media_type === 'video' && (
          <video src={sighting.photoUrl} muted playsInline preload="metadata" />
        )}
        {sighting.photoUrl && sighting.media_type !== 'video' && (
          <img
            src={sighting.photoUrl}
            alt={sighting.title}
            loading="lazy"
            title="Tap to view fullscreen"
            onClick={(e) => { e.stopPropagation(); setViewing(true); }}
          />
        )}
        {viewing && sighting.photoUrl && (
          <PhotoViewer
            src={sighting.photoUrl}
            alt={sighting.title}
            caption={`${sighting.title} · ${profileName(profiles, sighting.user_id)}${sighting.location_name ? ` · ${sighting.location_name}` : ''}`}
            onClose={() => setViewing(false)}
          />
        )}
        <span className="sighting-avatar">
          <Avatar profile={profiles[sighting.user_id]} size="small" />
        </span>
      </div>
      <div className="body">
        <h3>{sighting.title}</h3>
        <div>
          {sighting.loco && <span className="pill pill-signal">{sighting.loco}</span>}
          {sighting.category === 'freight' && <span className="pill"><FreightIcon size={26} /> Freight</span>}
          {sighting.category === 'heritage' && <span className="pill">🚂 Heritage</span>}
          {sighting.is_approximate && <span className="pill pill-green">Approx. location</span>}
        </div>
        <p className="muted small" style={{ marginBottom: 0 }}>
          {profileName(profiles, sighting.user_id)}
          {sighting.location_name && <> · {sighting.location_name}</>}
          <br />{formatDateTime(sighting.spotted_at)}
        </p>
        <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center' }}>
          <LikeButton sightingId={sighting.id} meId={meId} count={likeCount} liked={liked} onChange={onLikeChange} />
          <span
            className={`comment-count${unreadComments ? ' unread' : ''}`}
            aria-label={`${commentCount} comment${commentCount === 1 ? '' : 's'}${unreadComments ? ', unread' : ''}`}
            title={unreadComments ? 'Unread comments' : undefined}
          >
            💬 {commentCount}{unreadComments && <span className="unread-dot" aria-hidden="true"> ●</span>}
          </span>
        </div>
      </div>
    </article>
  );
}

function RecentList({
  sightings, profiles, onSelect, meId, likeCounts, commentCounts, unreadComments, myLikes, onLikeChange,
}: {
  sightings: Sighting[];
  profiles: ProfileMap;
  onSelect: (id: string) => void;
  meId: string;
  likeCounts: Record<string, number>;
  commentCounts: Record<string, number>;
  unreadComments: Record<string, boolean>;
  myLikes: Set<string>;
  onLikeChange: (sightingId: string, liked: boolean) => void;
}) {
  if (sightings.length === 0) return null;
  return (
    <>
      <h2 style={{ marginTop: 20 }}>Latest sightings</h2>
      <div className="feed">
        {sightings.map((s) => (
          <SightingCard key={s.id} sighting={s} profiles={profiles} onSelect={onSelect} meId={meId} likeCount={likeCounts[s.id] ?? 0} commentCount={commentCounts[s.id] ?? 0} unreadComments={!!unreadComments[s.id]} liked={myLikes.has(s.id)} onLikeChange={onLikeChange} />
        ))}
      </div>
    </>
  );
}

function CompleteProfile({ userId, onDone }: { userId: string; onDone: (p: Profile) => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = username.trim().toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      setError('Username must be 3–24 characters: lowercase letters, numbers or underscores.');
      return;
    }
    setBusy(true);
    const { data, error: err } = await db()
      .from('profiles')
      .insert({ id: userId, username: clean, display_name: displayName.trim().slice(0, 60) })
      .select('*')
      .single();
    setBusy(false);
    if (err) setError(err.message);
    else if (data) onDone(data as Profile);
  }

  return (
    <section className="card">
      <h2>One last step</h2>
      <p className="muted">Choose your spotter handle to finish setting up your profile.</p>
      {error && <div className="error" role="alert">{error}</div>}
      <form onSubmit={submit}>
        <label className="field">
          Username
          <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. gordon_spots" />
        </label>
        <label className="field">
          Display name
          <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} />
        </label>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Saving…' : 'Finish sign-up'}
        </button>
      </form>
    </section>
  );
}
