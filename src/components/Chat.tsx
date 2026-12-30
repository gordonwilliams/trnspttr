import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import { formatDateTime, isApproved, profileName, type ChatMessage, type Profile, type ProfileMap } from '../lib/types';
import Avatar from './Avatar';
import AccountBadge from './AccountBadge';
import { renderTagged, useTagAutocomplete } from './Tagging';

interface Props {
  me: Profile;
  profiles: ProfileMap;
  refreshProfiles: () => void;
  onReport: (contentType: 'chat_message', contentId: string) => void;
}

interface ChannelDef {
  id: string;
  label: string;
  blurb: string;
}

const CHANNEL_GROUPS: { label: string; channels: ChannelDef[] }[] = [
  {
    label: 'Main',
    channels: [
      { id: 'general', label: '💬 General', blurb: 'The main room for all members. Be kind, stay safe, no spam.' },
      { id: 'announcements', label: '📢 Announcements', blurb: 'News from Gordon — new features, challenge winners and outages.' },
    ],
  },
  {
    label: 'States',
    channels: [
      { id: 'vic', label: 'VIC', blurb: 'Victoria — Metro, V/Line and everything in between.' },
      { id: 'nsw', label: 'NSW', blurb: 'New South Wales — Sydney Trains, TrainLink and Metro.' },
      { id: 'qld', label: 'QLD', blurb: 'Queensland — Brisbane, the Gold and Sunshine Coasts and beyond.' },
      { id: 'sa', label: 'SA', blurb: 'South Australia — Adelaide Metro trains and trams.' },
      { id: 'wa', label: 'WA', blurb: 'Western Australia — Transperth and the south-west.' },
      { id: 'tas', label: 'TAS', blurb: 'Tasmania — heritage lines and freight.' },
      { id: 'act', label: 'ACT', blurb: 'Australian Capital Territory — Canberra light rail and Xplorers.' },
      { id: 'nt', label: 'NT', blurb: 'Northern Territory — the Ghan and the Top End.' },
    ],
  },
  {
    label: 'Topics',
    channels: [
      { id: 'heritage', label: '🚂 Heritage', blurb: 'Steam weekends, preserved lines and tour trains.' },
      { id: 'freight', label: '🚛 Freight', blurb: 'Freight movements, rare locos and heads-ups.' },
      { id: 'id-photo-help', label: '🔍 ID & photo help', blurb: '“What did I just see?”, camera settings and editing tips.' },
      { id: 'trip-reports', label: '🧭 Trip reports & meetups', blurb: 'Days out, lineside spots and organising a group session.' },
      { id: 'buffet-car', label: '🍽️ The Buffet Car', blurb: 'Off-topic — jokes, food and everything else.' },
    ],
  },
];

const ALL_CHANNELS = CHANNEL_GROUPS.flatMap((g) => g.channels);

function loadSeen(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem('trnspttr-chat-seen') || '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

export default function Chat({ me, profiles, refreshProfiles, onReport }: Props) {
  const [channel, setChannel] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('trnspttr-chat-channel');
      return saved && ALL_CHANNELS.some((c) => c.id === saved) ? saved : 'general';
    } catch {
      return 'general';
    }
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [unread, setUnread] = useState<Set<string>>(new Set());
  const [body, setBody] = useState('');
  const tagging = useTagAutocomplete(body, setBody, me.id, profiles);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef(channel);
  channelRef.current = channel;

  const markSeen = useCallback((id: string) => {
    const seen = loadSeen();
    seen[id] = new Date().toISOString();
    try { localStorage.setItem('trnspttr-chat-seen', JSON.stringify(seen)); } catch { /* ignore */ }
    setUnread((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Initial unread dots: any channel with a message newer than last seen.
  useEffect(() => {
    (async () => {
      const { data } = await db()
        .from('chat_messages')
        .select('channel, created_at, user_id')
        .order('created_at', { ascending: false })
        .limit(500);
      if (!data) return;
      const seen = loadSeen();
      const latest = new Map<string, string>();
      for (const row of data as { channel: string; created_at: string; user_id: string }[]) {
        if (row.user_id === me.id) continue;
        if (!latest.has(row.channel)) latest.set(row.channel, row.created_at);
      }
      const dots = new Set<string>();
      for (const [id, at] of latest) {
        if (id !== channelRef.current && (!seen[id] || at > seen[id])) dots.add(id);
      }
      setUnread(dots);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try { localStorage.setItem('trnspttr-chat-channel', channel); } catch { /* ignore */ }
    markSeen(channel);
    const supabase = db();
    let cancelled = false;
    setLoading(true);
    (async () => {
      const { data, error: err } = await supabase
        .from('chat_messages')
        .select('*')
        .eq('channel', channel)
        .order('created_at', { ascending: false })
        .limit(100);
      if (cancelled) return;
      if (err) setError(err.message);
      else setMessages(((data ?? []) as ChatMessage[]).reverse());
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [channel, markSeen]);

  useEffect(() => {
    const supabase = db();
    const sub = supabase
      .channel('chat-room')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const msg = payload.new as ChatMessage;
          refreshProfiles();
          if (msg.channel === channelRef.current) {
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
            markSeen(msg.channel);
          } else if (msg.user_id !== me.id) {
            setUnread((prev) => new Set(prev).add(msg.channel));
          }
        },
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const old = payload.old as { id?: string };
          if (old.id) setMessages((prev) => prev.filter((m) => m.id !== old.id));
        },
      )
      .subscribe();
    return () => { void supabase.removeChannel(sub); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBody('');
    const { error: err } = await db()
      .from('chat_messages')
      .insert({ user_id: me.id, body: text.slice(0, 1000), channel });
    if (err) {
      setError(err.message);
      setBody(text);
    }
  }

  async function remove(id: string) {
    if (!window.confirm('Delete this message?')) return;
    const { error: err } = await db().from('chat_messages').delete().eq('id', id);
    if (err) setError(err.message);
    else setMessages((prev) => prev.filter((m) => m.id !== id));
  }

  const active = ALL_CHANNELS.find((c) => c.id === channel) ?? ALL_CHANNELS[0];
  const approved = isApproved(me);
  const canPost = approved && (channel !== 'announcements' || me.is_admin);

  return (
    <section className="card" aria-label="Chat channels">
      <h2>💬 Spotters’ chat</h2>
      <div className="chat-channels">
        {CHANNEL_GROUPS.map((group) => (
          <div className="chat-channel-group" key={group.label}>
            <span className="chat-channel-group-label">{group.label}</span>
            {group.channels.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`chat-chip${c.id === channel ? ' chat-chip-active' : ''}`}
                aria-pressed={c.id === channel}
                onClick={() => setChannel(c.id)}
              >
                {c.label}
                {unread.has(c.id) && <span className="unread-dot" aria-label="unread messages" />}
              </button>
            ))}
          </div>
        ))}
      </div>
      <p className="muted small">{active.blurb}</p>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="chat-list" ref={listRef}>
        {loading ? (
          <p className="muted">Loading chat…</p>
        ) : messages.length === 0 ? (
          <div className="empty"><span className="big">🚂</span>No messages here yet. Say g’day!</div>
        ) : (
          messages.map((m) => (
            <div className="chat-msg" key={m.id}>
              <div className="msg-head">
                <Avatar profile={profiles[m.user_id]} /> <strong>{profileName(profiles, m.user_id)}</strong><AccountBadge profile={profiles[m.user_id]} />
                <span className="when">{formatDateTime(m.created_at)}</span>
                {(m.user_id === me.id || me.is_admin) && (
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => void remove(m.id)}>Delete</button>
                )}
                {m.user_id !== me.id && approved && (
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => onReport('chat_message', m.id)}>Report</button>
                )}
              </div>
              <div>{renderTagged(m.body, profiles)}</div>
            </div>
          ))
        )}
      </div>
      {canPost ? (
        <form className="chat-form tag-wrap" onSubmit={send}>
          {tagging.dropdown}
          {tagging.chips}
          <input
            type="text"
            value={body}
            onChange={(e) => tagging.onChange(e.target.value)}
            placeholder={`Message ${active.label.replace(/^\S+\s/, '')}…`}
            maxLength={1000}
            aria-label="Chat message"
          />
          <button type="submit" className="btn btn-primary" disabled={!body.trim()}>Send</button>
        </form>
      ) : (
        <p className="muted small">{approved
          ? 'Only Gordon posts in Announcements — reply in General or your state channel.'
          : '💬 Chat unlocks once Gordon approves your account — have a read meanwhile.'}</p>
      )}
    </section>
  );
}
