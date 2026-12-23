import { useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { formatDateTime, type Profile } from '../lib/types';

interface Note {
  id: string;
  user_id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export default function Notes({ me }: { me: Profile }) {
  const [notes, setNotes] = useState<Note[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const { data, error: err } = await db()
      .from('user_notes')
      .select('*')
      .eq('user_id', me.id)
      .order('updated_at', { ascending: false });
    if (err) setError('Notes are unavailable right now.');
    else setNotes((data ?? []) as Note[]);
    setLoaded(true);
  }

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!body.trim() && !title.trim()) return;
    setBusy(true);
    setError(null);
    const supabase = db();
    const payload = {
      user_id: me.id,
      title: title.trim().slice(0, 200),
      body: body.slice(0, 20000),
      updated_at: new Date().toISOString(),
    };
    const { error: err } = editingId
      ? await supabase.from('user_notes').update(payload).eq('id', editingId)
      : await supabase.from('user_notes').insert(payload);
    setBusy(false);
    if (err) {
      setError('Could not save that note. Please try again.');
      return;
    }
    setTitle('');
    setBody('');
    setEditingId(null);
    void load();
  }

  async function remove(note: Note) {
    if (!window.confirm('Delete this note?')) return;
    await db().from('user_notes').delete().eq('id', note.id);
    if (editingId === note.id) {
      setEditingId(null);
      setTitle('');
      setBody('');
    }
    void load();
  }

  return (
    <section aria-label="My notes">
      <div className="card">
        <h2>📝 My notes</h2>
        <p className="muted small">
          Your private spotting notebook — loco numbers, wish lists, trip plans, anything.
          Only you can see these, and they’re saved to your account.
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="field">
          <label htmlFor="note-title">Title (optional)</label>
          <input
            id="note-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Locos still to catch"
            maxLength={200}
          />
        </div>
        <div className="field">
          <label htmlFor="note-body">Note</label>
          <textarea
            id="note-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write anything…"
            rows={6}
            maxLength={20000}
          />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void save()}>
            {editingId ? 'Save changes' : 'Add note'}
          </button>
          {editingId && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => { setEditingId(null); setTitle(''); setBody(''); }}
            >
              Cancel edit
            </button>
          )}
        </div>
      </div>

      {!loaded && <p className="muted">Loading notes…</p>}
      {loaded && notes.length === 0 && (
        <div className="card"><p className="muted">No notes yet — add your first above.</p></div>
      )}
      {notes.map((note) => (
        <div className="card" key={note.id}>
          {note.title && <strong>{note.title}</strong>}
          <p style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{note.body}</p>
          <p className="muted small">Updated {formatDateTime(note.updated_at)}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => { setEditingId(note.id); setTitle(note.title); setBody(note.body); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
            >
              Edit
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => void remove(note)}>
              Delete
            </button>
          </div>
        </div>
      ))}
    </section>
  );
}
