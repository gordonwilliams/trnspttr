import { useEffect, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import {
  formatDateTime, profileName,
  type InviteCode, type Profile, type ProfileMap, type Report,
} from '../lib/types';

interface Props {
  me: Profile;
  profiles: ProfileMap;
  mySightingCount: number;
  onProfileUpdated: (profile: Profile) => void;
}

function randomCode(): string {
  const part = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(3)))
      .map((b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31])
      .join('');
  return `TRN-${part()}-${part()}`;
}

export default function ProfilePanel({ me, profiles, mySightingCount, onProfileUpdated }: Props) {
  const [displayName, setDisplayName] = useState(me.display_name);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codes, setCodes] = useState<InviteCode[]>([]);
  const [maxUses, setMaxUses] = useState(5);
  const [note, setNote] = useState('');
  const [reports, setReports] = useState<Report[]>([]);

  async function loadAdmin() {
    if (!me.is_admin) return;
    const supabase = db();
    const [codesRes, reportsRes] = await Promise.all([
      supabase.from('invite_codes').select('*').order('created_at', { ascending: false }),
      supabase.from('reports').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    if (codesRes.data) setCodes(codesRes.data as InviteCode[]);
    if (reportsRes.data) setReports(reportsRes.data as Report[]);
  }

  useEffect(() => { void loadAdmin(); }, [me.is_admin]); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    const { data, error: err } = await db()
      .from('profiles')
      .update({ display_name: displayName.trim().slice(0, 60) })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) { onProfileUpdated(data as Profile); setNotice('Profile saved.'); }
  }

  async function createCode(e: FormEvent) {
    e.preventDefault();
    setError(null); setNotice(null);
    const code = randomCode();
    const { error: err } = await db().from('invite_codes').insert({
      code,
      created_by: me.id,
      note: note.trim() || null,
      max_uses: Math.max(1, Math.min(100, maxUses || 1)),
    });
    if (err) setError(err.message);
    else { setNotice(`Invite code created: ${code}`); setNote(''); await loadAdmin(); }
  }

  async function setReportStatus(id: string, status: Report['status']) {
    const { error: err } = await db().from('reports').update({ status }).eq('id', id);
    if (err) setError(err.message);
    else await loadAdmin();
  }

  return (
    <section aria-label="Your profile">
      <div className="card">
        <h2>👤 {me.display_name || me.username}</h2>
        <p className="muted">
          @{me.username}{me.is_admin ? ' · Admin' : ''} · {mySightingCount} sighting{mySightingCount === 1 ? '' : 's'} posted
        </p>
        {error && <div className="error" role="alert">{error}</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        <form onSubmit={saveProfile}>
          <label className="field">
            Display name
            <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} />
          </label>
          <button type="submit" className="btn btn-primary">Save profile</button>
        </form>
        <div className="row" style={{ marginTop: 16 }}>
          <button type="button" className="btn btn-ghost" onClick={() => void db().auth.signOut()}>
            Log out
          </button>
        </div>
      </div>

      {me.is_admin && (
        <>
          <div className="card">
            <h2>🎟️ Admin — invite codes</h2>
            <p className="muted small">
              Create a code, then send it privately to a friend. They enter it on the sign-up form.
              Codes are enforced by the database; never post them publicly.
            </p>
            <form onSubmit={createCode}>
              <label className="field">
                How many sign-ups may use it?
                <input type="number" min={1} max={100} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} />
              </label>
              <label className="field">
                Note (who is it for?)
                <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. First friends batch" />
              </label>
              <button type="submit" className="btn btn-primary">Create invite code</button>
            </form>
            {codes.length > 0 && (
              <table className="admin" style={{ marginTop: 14 }}>
                <thead><tr><th>Code</th><th>Used</th><th>Note</th></tr></thead>
                <tbody>
                  {codes.map((c) => (
                    <tr key={c.code}>
                      <td><code>{c.code}</code></td>
                      <td>{c.uses}/{c.max_uses}</td>
                      <td>{c.note ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card">
            <h2>🚩 Admin — reports</h2>
            {reports.length === 0 && <p className="muted">No reports. All quiet on the line.</p>}
            {reports.map((r) => (
              <div className="comment" key={r.id}>
                <div className="msg-head">
                  <strong>{r.content_type.replace('_', ' ')}</strong>
                  <span className="when">{formatDateTime(r.created_at)}</span>
                  <span className="pill">{r.status}</span>
                </div>
                <div>{r.reason}</div>
                <div className="muted small">
                  Reported by {profileName(profiles, r.reporter_id)} · content id <code>{r.content_id}</code>
                </div>
                {r.status === 'open' && (
                  <div className="row" style={{ marginTop: 6 }}>
                    <button type="button" className="btn btn-small" onClick={() => void setReportStatus(r.id, 'resolved')}>Mark resolved</button>
                    <button type="button" className="btn btn-small btn-ghost" onClick={() => void setReportStatus(r.id, 'dismissed')}>Dismiss</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
