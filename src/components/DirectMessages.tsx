import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import {
  formatDateTime, isApproved, profileName,
  type DirectMessage, type Profile, type ProfileMap,
} from '../lib/types';
import Avatar from './Avatar';
import AccountBadge from './AccountBadge';

interface Props {
  me: Profile;
  profiles: ProfileMap;
  refreshProfiles: () => void;
}

export default function DirectMessages({ me, profiles, refreshProfiles }: Props) {
  const [messages, setMessages] = useState<DirectMessage[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [memberSearch, setMemberSearch] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const supabase = db();
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase
        .from('direct_messages')
        .select('*')
        .order('created_at', { ascending: true })
        .limit(500);
      if (cancelled) return;
      if (err) setError(err.message);
      else setMessages((data ?? []) as DirectMessage[]);
      setLoading(false);
    })();

    const channel = supabase
      .channel('direct-messages')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'direct_messages' },
        (payload) => {
          const msg = payload.new as DirectMessage;
          if (msg.sender_id !== me.id && msg.recipient_id !== me.id) return;
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          refreshProfiles();
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'direct_messages' },
        (payload) => {
          const old = payload.old as { id?: string };
          if (old.id) setMessages((prev) => prev.filter((m) => m.id !== old.id));
        },
      )
      .subscribe();
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const threadIds = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of messages) {
      const other = m.sender_id === me.id ? m.recipient_id : m.sender_id;
      seen.set(other, m.created_at);
    }
    return [...seen.entries()].sort((a, b) => b[1].localeCompare(a[1])).map(([id]) => id);
  }, [messages, me.id]);

  // Hide welcome-only threads from the sender's list: as admin, Gordon's
  // automatic welcome DM would otherwise list every member as a
  // "conversation". A thread appears once the member replies or Gordon
  // sends anything beyond the welcome. Recipients still see the welcome
  // thread so they can reply to it.
  const visibleThreadIds = useMemo(
    () =>
      threadIds.filter((id) =>
        messages.some(
          (m) =>
            ((m.sender_id === me.id && m.recipient_id === id) ||
              (m.sender_id === id && m.recipient_id === me.id)) &&
            !(m.sender_id === me.id && m.body.startsWith('Welcome to TRNSPTTR,')),
        ),
      ),
    [threadIds, messages, me.id],
  );
  const hiddenWelcomeCount = threadIds.length - visibleThreadIds.length;

  const messageable = useMemo(
    () =>
      Object.values(profiles)
        .filter((p) => p.id !== me.id && (me.is_admin || p.dm_enabled || threadIds.includes(p.id)))
        .sort((a, b) => profileName(profiles, a.id).localeCompare(profileName(profiles, b.id))),
    [profiles, me.id, threadIds],
  );

  const memberQuery = memberSearch.trim().toLowerCase();
  const filteredMembers = memberQuery
    ? messageable.filter((p) =>
        `${p.display_name ?? ''} ${p.username}`.toLowerCase().includes(memberQuery),
      )
    : messageable;
  // Keep the unsearched list short as membership grows; search finds anyone.
  const visibleMembers = memberQuery ? filteredMembers : filteredMembers.slice(0, 20);
  const hiddenMemberCount = filteredMembers.length - visibleMembers.length;

  const thread = useMemo(
    () =>
      selectedId
        ? messages.filter(
            (m) =>
              (m.sender_id === me.id && m.recipient_id === selectedId) ||
              (m.sender_id === selectedId && m.recipient_id === me.id),
          )
        : [],
    [messages, me.id, selectedId],
  );

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread, selectedId]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text || !selectedId) return;
    setBody('');
    const { error: err } = await db()
      .from('direct_messages')
      .insert({ sender_id: me.id, recipient_id: selectedId, body: text.slice(0, 2000) });
    if (err) {
      setError(
        err.message.includes('row-level security')
          ? 'That member has not enabled direct messages.'
          : err.message,
      );
      setBody(text);
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this message?')) return;
    const { error: err } = await db().from('direct_messages').delete().eq('id', id);
    if (err) setError(err.message);
    else setMessages((prev) => prev.filter((m) => m.id !== id));
  }

  const selected = selectedId ? profiles[selectedId] : null;

  return (
    <section className="card" aria-label="Direct messages">
      <h2>✉️ Direct messages</h2>
      <p className="muted small">
        {me.is_admin
          ? 'As admin, you can message any member.'
          : 'Message members who have enabled direct messages on their profile.'}
        {me.dm_enabled
          ? ' You have direct messages enabled, so members can message you too.'
          : ' Enable direct messages on your Profile tab if you would like members to message you.'}
      </p>
      {error && <div className="error" role="alert">{error}</div>}

      {!selectedId ? (
        loading ? (
          <p className="muted">Loading messages…</p>
        ) : (
          <>
            {visibleThreadIds.length > 0 && (
              <>
                <h3>Your conversations</h3>
                {visibleThreadIds.map((id) => {
                  const last = [...messages]
                    .reverse()
                    .find((m) => m.sender_id === id || m.recipient_id === id);
                  return (
                    <button
                      key={id}
                      type="button"
                      className="btn btn-block"
                      style={{ textAlign: 'left', marginBottom: 8 }}
                      onClick={() => setSelectedId(id)}
                    >
                      <Avatar profile={profiles[id]} />{' '}
                      <strong>{profileName(profiles, id)}</strong><AccountBadge profile={profiles[id]} />
                      {last && <span className="muted small"> · {last.body.slice(0, 60)}</span>}
                    </button>
                  );
                })}
              </>
            )}
            {hiddenWelcomeCount > 0 && (
              <p className="muted small">
                {hiddenWelcomeCount} welcome-only conversation{hiddenWelcomeCount === 1 ? '' : 's'}{' '}
                hidden — members appear under Your conversations once they reply, or once you
                message them again. You can still reach anyone via Message a member below.
              </p>
            )}
            <h3>Message a member</h3>
            {messageable.length > 0 && (
              <input
                type="search"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Search members by name or @username…"
                aria-label="Search members"
                style={{ width: '100%', marginBottom: 10 }}
              />
            )}
            {messageable.length === 0 ? (
              <p className="muted">
                No members have enabled direct messages yet. When a friend joins and turns
                them on in their Profile, they will appear here.
              </p>
            ) : visibleMembers.length === 0 ? (
              <p className="muted">No members match “{memberSearch.trim()}”.</p>
            ) : (
              <>
              {visibleMembers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="btn btn-block"
                  style={{ textAlign: 'left', marginBottom: 8 }}
                  onClick={() => setSelectedId(p.id)}
                >
                  <Avatar profile={p} /> <strong>{profileName(profiles, p.id)}</strong><AccountBadge profile={p} />
                  <span className="muted small"> @{p.username}</span>
                </button>
              ))}
              {hiddenMemberCount > 0 && (
                <p className="muted small">
                  …and {hiddenMemberCount} more member{hiddenMemberCount === 1 ? '' : 's'} — search above to find them.
                </p>
              )}
              </>
            )}
          </>
        )
      ) : (
        <>
          <div className="row" style={{ alignItems: 'center' }}>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setSelectedId(null)}>
              ← All messages
            </button>
            <Avatar profile={selected} />
            <strong>{profileName(profiles, selectedId)}</strong><AccountBadge profile={profiles[selectedId]} />
          </div>
          <div className="chat-list" ref={listRef} style={{ marginTop: 12 }}>
            {thread.length === 0 ? (
              <div className="empty"><span className="big">✉️</span>No messages yet. Say g’day!</div>
            ) : (
              thread.map((m) => (
                <div className="chat-msg" key={m.id}>
                  <div className="msg-head">
                    <Avatar profile={profiles[m.sender_id]} />{' '}
                    <strong>{m.sender_id === me.id ? 'You' : profileName(profiles, m.sender_id)}</strong>{m.sender_id !== me.id && <AccountBadge profile={profiles[m.sender_id]} />}
                    <span className="when">{formatDateTime(m.created_at)}</span>
                    {m.sender_id === me.id && (
                      <button type="button" className="btn btn-small btn-ghost" onClick={() => void remove(m.id)}>
                        Delete
                      </button>
                    )}
                  </div>
                  <div>{m.body}</div>
                </div>
              ))
            )}
          </div>
          {isApproved(me) ? (
            <form className="chat-form" onSubmit={send}>
              <input
                type="text"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={`Message ${profileName(profiles, selectedId)}…`}
                maxLength={2000}
                aria-label="Direct message"
              />
              <button type="submit" className="btn btn-primary" disabled={!body.trim()}>Send</button>
            </form>
          ) : (
            <p className="muted small">✉️ Messaging unlocks once Gordon approves your account.</p>
          )}
        </>
      )}
    </section>
  );
}
