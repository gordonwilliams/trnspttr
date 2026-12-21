import { useEffect, useRef, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import { formatDateTime, profileName, type ChatMessage, type Profile, type ProfileMap } from '../lib/types';
import Avatar from './Avatar';

interface Props {
  me: Profile;
  profiles: ProfileMap;
  refreshProfiles: () => void;
  onReport: (contentType: 'chat_message', contentId: string) => void;
}

export default function Chat({ me, profiles, refreshProfiles, onReport }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const supabase = db();
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase
        .from('chat_messages')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (cancelled) return;
      if (err) setError(err.message);
      else setMessages(((data ?? []) as ChatMessage[]).reverse());
      setLoading(false);
    })();

    const channel = supabase
      .channel('chat-room')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const msg = payload.new as ChatMessage;
          setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
          refreshProfiles();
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
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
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
      .insert({ user_id: me.id, body: text.slice(0, 1000) });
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

  return (
    <section className="card" aria-label="Chat room">
      <h2>💬 Spotters’ chat</h2>
      <p className="muted small">One shared room for all members. Be kind, stay safe, no spam.</p>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="chat-list" ref={listRef}>
        {loading ? (
          <p className="muted">Loading chat…</p>
        ) : messages.length === 0 ? (
          <div className="empty"><span className="big">🚂</span>No messages yet. Say g’day!</div>
        ) : (
          messages.map((m) => (
            <div className="chat-msg" key={m.id}>
              <div className="msg-head">
                <Avatar profile={profiles[m.user_id]} /> <strong>{profileName(profiles, m.user_id)}</strong>
                <span className="when">{formatDateTime(m.created_at)}</span>
                {(m.user_id === me.id || me.is_admin) && (
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => void remove(m.id)}>Delete</button>
                )}
                {m.user_id !== me.id && (
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => onReport('chat_message', m.id)}>Report</button>
                )}
              </div>
              <div>{m.body}</div>
            </div>
          ))
        )}
      </div>
      <form className="chat-form" onSubmit={send}>
        <input
          type="text"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Message the room…"
          maxLength={1000}
          aria-label="Chat message"
        />
        <button type="submit" className="btn btn-primary" disabled={!body.trim()}>Send</button>
      </form>
    </section>
  );
}
