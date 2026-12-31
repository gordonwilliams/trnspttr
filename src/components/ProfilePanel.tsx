import { useEffect, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import { compressImage } from '../lib/image';
import Avatar from './Avatar';
import PasswordForm, { sendPasswordResetEmail } from './PasswordForm';
import AccountBadge from './AccountBadge';
import AdminReports from './AdminReports';
import { currentPushState, disablePush, enablePush, type PushState } from '../lib/push';
import {
  effectiveAccountType, formatDateTime, profileName,
  type AccountType, type ApprovalStatus, type InviteCode, type Profile, type ProfileMap, type Report,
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
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [typeOverrides, setTypeOverrides] = useState<Record<string, AccountType>>({});
  const [typeBusy, setTypeBusy] = useState<string | null>(null);
  const [approvalOverrides, setApprovalOverrides] = useState<Record<string, ApprovalStatus>>({});
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [pushState, setPushState] = useState<PushState | 'loading'>('loading');
  const [pushBusy, setPushBusy] = useState(false);
  const [emailSubject, setEmailSubject] = useState('TRNSPTTR update');
  const [emailBody, setEmailBody] = useState(`Hi everyone,

Gordon here with a quick TRNSPTTR update.

[Your message here]

Thanks for being part of this — the sightings, chat and local knowledge you're all sharing is exactly what makes TRNSPTTR work.

Happy spotting,
Gordon
TRNSPTTR admin`);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailResult, setEmailResult] = useState<string | null>(null);
  const [emailArmed, setEmailArmed] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteFeedback, setDeleteFeedback] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [adminDeleteArmed, setAdminDeleteArmed] = useState<string | null>(null);
  const [adminDeleteBusy, setAdminDeleteBusy] = useState<string | null>(null);
  const [adminDeleteMsg, setAdminDeleteMsg] = useState<string | null>(null);

  async function emailResetLink() {
    setResetBusy(true);
    setResetMsg(null);
    try {
      const { data } = await db().auth.getUser();
      const email = data.user?.email;
      if (!email) throw new Error('Could not find your account email.');
      await sendPasswordResetEmail(email);
      setResetMsg(`Reset link sent to ${email}. Check your inbox (and spam folder) — the link lets you set a new password.`);
    } catch (e) {
      setResetMsg(e instanceof Error ? e.message : 'Could not send the reset email. Try again in a few minutes.');
    } finally {
      setResetBusy(false);
    }
  }

  async function callDeleteAccount(body: Record<string, string>) {
    const { data } = await db().auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error('Not signed in.');
    const res = await fetch('/api/delete-account', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Deletion failed (${res.status}).`);
    return out;
  }

  async function deleteMyAccount() {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await callDeleteAccount({ reason: deleteReason, feedback: deleteFeedback });
      await db().auth.signOut().catch(() => undefined);
      window.location.reload();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Deletion failed.');
      setDeleteBusy(false);
    }
  }

  async function adminDeleteMember(m: Profile) {
    setAdminDeleteBusy(m.id);
    setAdminDeleteMsg(null);
    try {
      await callDeleteAccount({ targetUsername: m.username });
      setAdminDeleteMsg(`@${m.username} deleted. Confirmation and exit-survey email sent to them; notice sent to you.`);
      setAdminDeleteArmed(null);
    } catch (e) {
      setAdminDeleteMsg(e instanceof Error ? e.message : 'Deletion failed.');
    } finally {
      setAdminDeleteBusy(null);
    }
  }

  async function sendMemberEmail() {
    setEmailBusy(true);
    setEmailResult(null);
    try {
      const { data } = await db().auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error('Not signed in.');
      const res = await fetch('/api/member-email', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ subject: emailSubject, text: emailBody }),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || `Send failed (${res.status}).`);
      setEmailResult(`Sent to ${out.sent} of ${out.recipients} approved members. Confirmation email on its way to you.`);
      setEmailSubject('TRNSPTTR update');
      setEmailBody(`Hi everyone,

Gordon here with a quick TRNSPTTR update.

[Your message here]

Thanks for being part of this — the sightings, chat and local knowledge you're all sharing is exactly what makes TRNSPTTR work.

Happy spotting,
Gordon
TRNSPTTR admin`);
    } catch (e) {
      setEmailResult(e instanceof Error ? e.message : 'Send failed.');
    } finally {
      setEmailBusy(false);
    }
  }

  useEffect(() => {
    void currentPushState().then(setPushState).catch(() => setPushState('unsupported'));
  }, []);
  const approvalOf = (m: Profile): ApprovalStatus =>
    approvalOverrides[m.id] ?? m.approval_status ?? 'approved';
  const pendingMembers = Object.values(profiles)
    .filter((m) => approvalOf(m) === 'pending')
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const rejectedMembers = Object.values(profiles)
    .filter((m) => approvalOf(m) === 'rejected')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const memberQuery = memberSearch.trim().toLowerCase();
  const matchingMembers = memberQuery
    ? Object.values(profiles)
        .filter((m) => `${m.display_name ?? ''} ${m.username}`.toLowerCase().includes(memberQuery))
        .sort((a, b) => profileName(profiles, a.id).localeCompare(profileName(profiles, b.id)))
    : [];
  const [gameBest, setGameBest] = useState<{
    best_score: number;
    best_rank: string | null;
    games_played: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    db()
      .from('game_scores')
      .select('best_score, best_rank, games_played')
      .eq('game', 'coupling-up')
      .eq('user_id', me.id)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled && data) setGameBest(data as typeof gameBest);
      });
    return () => {
      cancelled = true;
    };
  }, [me.id]);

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

  async function uploadAvatar(file: File | null) {
    if (!file) return;
    setError(null); setNotice(null); setAvatarBusy(true);
    const supabase = db();
    const oldPath = me.avatar_url;
    try {
      const blob = await compressImage(file, 512, 0.85);
      const path = `${me.id}/avatar-${crypto.randomUUID()}.jpg`;
      const { error: upErr } = await supabase.storage
        .from('sighting-photos')
        .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (upErr) throw upErr;
      const { data, error: err } = await supabase
        .from('profiles')
        .update({ avatar_url: path })
        .eq('id', me.id)
        .select('*')
        .single();
      if (err) {
        await supabase.storage.from('sighting-photos').remove([path]).catch(() => undefined);
        throw err;
      }
      if (oldPath && oldPath !== path) {
        await supabase.storage.from('sighting-photos').remove([oldPath]).catch(() => undefined);
      }
      const { data: signed } = await supabase.storage
        .from('sighting-photos')
        .createSignedUrl(path, 3600);
      onProfileUpdated({ ...(data as Profile), avatarUrl: signed?.signedUrl });
      setNotice('Profile picture updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update your profile picture. Try a JPG or PNG.');
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    setError(null); setNotice(null); setAvatarBusy(true);
    const supabase = db();
    const oldPath = me.avatar_url;
    const { data, error: err } = await supabase
      .from('profiles')
      .update({ avatar_url: null })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) {
      if (oldPath) await supabase.storage.from('sighting-photos').remove([oldPath]).catch(() => undefined);
      onProfileUpdated({ ...(data as Profile), avatarUrl: undefined });
      setNotice('Profile picture removed.');
    }
    setAvatarBusy(false);
  }

  async function setDmEnabled(enabled: boolean) {
    setError(null); setNotice(null);
    const { data, error: err } = await db()
      .from('profiles')
      .update({ dm_enabled: enabled })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) {
      onProfileUpdated({ ...(data as Profile), avatarUrl: me.avatarUrl });
      setNotice(enabled ? 'Direct messages enabled — members can message you.' : 'Direct messages disabled.');
    }
  }

  async function setEmailNotifications(enabled: boolean) {
    setError(null); setNotice(null);
    const { data, error: err } = await db()
      .from('profiles')
      .update({ email_notifications: enabled })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) {
      onProfileUpdated({ ...(data as Profile), avatarUrl: me.avatarUrl });
      setNotice(enabled
        ? 'Email notifications on — we’ll email you when a new sighting is uploaded.'
        : 'Email notifications off.');
    }
  }

  async function setFreightAlerts(enabled: boolean) {
    setError(null); setNotice(null);
    const { data, error: err } = await db()
      .from('profiles')
      .update({ freight_alerts: enabled })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) {
      onProfileUpdated({ ...(data as Profile), avatarUrl: me.avatarUrl });
      setNotice(enabled
        ? 'Freight alerts on — you’ll be notified when a member posts a freight sighting.'
        : 'Freight alerts off.');
    }
  }

  async function setAllowTags(enabled: boolean) {
    setError(null); setNotice(null);
    const { data, error: err } = await db()
      .from('profiles')
      .update({ allow_tags: enabled })
      .eq('id', me.id)
      .select('*')
      .single();
    if (err) setError(err.message);
    else if (data) {
      onProfileUpdated({ ...(data as Profile), avatarUrl: me.avatarUrl });
      setNotice(enabled
        ? 'Tagging on — members can @tag you in chat and comments, and you’ll be notified.'
        : 'Tagging off — you won’t appear in @tag lists or get tag notifications.');
    }
  }

  async function setPhoneNotifications(enabled: boolean) {
    setError(null); setNotice(null); setPushBusy(true);
    try {
      const state = enabled ? await enablePush(me.id) : await disablePush(me.id);
      setPushState(state);
      onProfileUpdated({ ...me, phone_notifications: state === 'on' });
      if (state === 'on') setNotice('Phone notifications on — messages, comments, likes and tags will buzz this phone.');
      else if (state === 'denied') setError('Notifications are blocked for TRNSPTTR in your browser settings — allow them there, then try again.');
      else if (state === 'unsupported') setError('Phone notifications need the installed app: on iPhone, add TRNSPTTR to your Home Screen first, then open it from there.');
      else if (state === 'not-configured') setError('Phone notifications are not set up on the server yet — try again soon.');
      else setNotice('Phone notifications off.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not change phone notifications.');
      void currentPushState().then(setPushState).catch(() => undefined);
    } finally {
      setPushBusy(false);
    }
  }

  async function setAccountType(member: Profile, next: AccountType) {
    setError(null); setNotice(null); setTypeBusy(member.id);
    const { error: err } = await db().rpc('set_account_type', {
      p_user_id: member.id,
      p_account_type: next,
    });
    setTypeBusy(null);
    if (err) {
      setError(`Could not change @${member.username}'s account type: ${err.message}`);
    } else {
      setTypeOverrides((prev) => ({ ...prev, [member.id]: next }));
      if (member.id === me.id) onProfileUpdated({ ...me, account_type: next, is_admin: next === 'admin' });
      setNotice(`@${member.username} is now ${next}. Badges update for everyone on refresh.`);
    }
  }

  async function setApproval(member: Profile, status: ApprovalStatus) {
    setError(null); setNotice(null); setApprovalBusy(member.id);
    const { error: err } = await db().rpc('set_approval_status', {
      p_user_id: member.id,
      p_status: status,
    });
    setApprovalBusy(null);
    if (err) {
      setError(`Could not update @${member.username}: ${err.message}`);
    } else {
      setApprovalOverrides((prev) => ({ ...prev, [member.id]: status }));
      setNotice(status === 'approved'
        ? `✅ @${member.username} approved — welcome DM and approval email are on their way.`
        : status === 'rejected'
          ? `@${member.username} rejected — they can look around but cannot post.`
          : `@${member.username} moved back to pending.`);
    }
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
        <div className="row" style={{ alignItems: 'center' }}>
          <Avatar profile={profiles[me.id] ?? me} size="large" />
          <h2 style={{ margin: 0 }}>{me.display_name || me.username}<AccountBadge profile={me} /></h2>
        </div>
        <p className="muted">
          @{me.username} · {mySightingCount} sighting{mySightingCount === 1 ? '' : 's'} posted
        </p>
        {gameBest && (
          <p style={{ margin: '4px 0 10px' }}>
            <span className="pill pill-signal">
              🎮 Coupling Up best: {gameBest.best_score}/250
              {gameBest.best_rank ? ` · ${gameBest.best_rank}` : ''}
            </span>
          </p>
        )}
        {error && <div className="error" role="alert">{error}</div>}
        {notice && <div className="notice" role="status">{notice}</div>}
        <div className="field">
          <label htmlFor="profile-picture">Profile picture</label>
          <span className="hint">Shown beside your sightings, comments and chat messages. Compressed on your phone; photo GPS/EXIF is stripped.</span>
          <input
            id="profile-picture"
            type="file"
            accept="image/*"
            disabled={avatarBusy}
            onChange={(e) => void uploadAvatar(e.target.files?.[0] ?? null)}
          />
          {avatarBusy && <span className="hint">Updating picture…</span>}
          {me.avatar_url && !avatarBusy && (
            <button type="button" className="btn btn-small btn-ghost" onClick={() => void removeAvatar()}>
              Remove profile picture
            </button>
          )}
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={Boolean(me.dm_enabled)}
              onChange={(e) => void setDmEnabled(e.target.checked)}
              style={{ width: 'auto', marginRight: 8 }}
            />
            Allow direct messages
          </label>
          <span className="hint">Members can only message you directly if this is on. Replies in conversations you started always work.</span>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={Boolean(me.email_notifications)}
              onChange={(e) => void setEmailNotifications(e.target.checked)}
              style={{ width: 'auto', marginRight: 8 }}
            />
            Email me about new sightings
          </label>
          <span className="hint">We’ll email you the basics when another member uploads a sighting. Untick any time to opt out.</span>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={Boolean(me.freight_alerts)}
              onChange={(e) => void setFreightAlerts(e.target.checked)}
              style={{ width: 'auto', marginRight: 8 }}
            />
            Freight alerts
          </label>
          <span className="hint">Get a notification the moment a member posts a freight sighting, so you can intercept it down the line.</span>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={pushState === 'on'}
              disabled={pushBusy || pushState === 'loading'}
              onChange={(e) => void setPhoneNotifications(e.target.checked)}
              style={{ width: 'auto', marginRight: 8 }}
            />
            Phone notifications
          </label>
          <span className="hint">
            Buzz this phone for direct messages, comments, likes and tags — only if you turn this on.
            {pushState === 'unsupported' && ' On iPhone this needs TRNSPTTR added to your Home Screen first.'}
            {pushState === 'denied' && ' Currently blocked in your browser settings.'}
          </span>
        </div>
        <div className="field">
          <label>
            <input
              type="checkbox"
              checked={Boolean(me.allow_tags)}
              onChange={(e) => void setAllowTags(e.target.checked)}
              style={{ width: 'auto', marginRight: 8 }}
            />
            Notify me when I'm tagged
          </label>
          <span className="hint">Members can @tag you in chat and comments either way — turn this on to get a notification (your tag shows blue). Off by default.</span>
        </div>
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
        <div style={{ marginTop: 24, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <h3>Password</h3>
          <p className="muted small">
            Change your password here. Forgotten your current one? We can email you a
            reset link instead.
          </p>
          <PasswordForm requireCurrent submitLabel="Change password" />
          <div className="row" style={{ marginTop: 10 }}>
            <button type="button" className="btn btn-ghost" disabled={resetBusy}
              onClick={() => void emailResetLink()}>
              {resetBusy ? 'Sending…' : 'Email me a password reset link'}
            </button>
          </div>
          {resetMsg && <p className="muted small" role="status">{resetMsg}</p>}
        </div>
        <div style={{ marginTop: 24, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <h3>Delete my account</h3>
          <p className="muted small">
            Permanently deletes your account and everything associated with it — sightings,
            photos and videos, comments, chat messages, direct messages, likes, notes and
            game scores. This cannot be undone. We'll email you a confirmation.
          </p>
          <label className="field">
            Why are you leaving? (optional)
            <select value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ width: '100%' }}>
              <option value="">Prefer not to say</option>
              <option>Too many notifications</option>
              <option>Not using it</option>
              <option>Privacy concerns</option>
              <option>Found another community</option>
              <option>Other</option>
            </select>
          </label>
          <label className="field">
            Anything we could do better? (optional)
            <textarea value={deleteFeedback} onChange={(e) => setDeleteFeedback(e.target.value)} rows={3} maxLength={2000} />
          </label>
          <label className="field">
            Type your username @{me.username} to confirm
            <input type="text" value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} autoComplete="off" />
          </label>
          <button type="button" className="btn btn-danger"
            disabled={deleteBusy || deleteConfirm.trim() !== me.username}
            onClick={() => void deleteMyAccount()}>
            {deleteBusy ? 'Deleting…' : 'Permanently delete my account'}
          </button>
          {deleteError && <p className="error" role="alert">{deleteError}</p>}
        </div>
      </div>

      {me.is_admin && (
        <>
          <div className="card">
            <h2>Admin — email all members</h2>
            <p className="muted small">
              Sends to approved members only, each their own copy. Replies come back to the
              TRNSPTTR sender inbox.
            </p>
            <label className="field">
              Subject
              <input type="text" value={emailSubject} onChange={(e) => setEmailSubject(e.target.value)} maxLength={200} />
            </label>
            <label className="field">
              Message
              <textarea value={emailBody} onChange={(e) => setEmailBody(e.target.value)} rows={18} />
            </label>
            <button type="button" className="btn btn-primary" disabled={emailBusy || !emailSubject.trim() || !emailBody.trim()}
              onClick={() => { if (emailArmed) { setEmailArmed(false); void sendMemberEmail(); } else setEmailArmed(true); }}>
              {emailBusy ? 'Sending…' : emailArmed ? 'Tap again to confirm send' : 'Send to all approved members'}
            </button>
            {emailResult && <p className="muted small" role="status">{emailResult}</p>}
          </div>
          <AdminReports profiles={profiles} />
          <div className="card">
              <h2>⏳ Admin — member approvals
                <span className="pill pill-signal" style={{ marginLeft: 8 }}>{pendingMembers.length} waiting</span>
              </h2>
              <p className="muted small">
                People who joined without an invite code. They can look around but cannot
                post until you approve them. Approving sends their welcome DM and an approval email.
              </p>
              {pendingMembers.length === 0 && (
                <p className="muted small">No one waiting — new applications will appear here. 🎉</p>
              )}
              {pendingMembers.map((m) => (
                <div key={m.id} className="comment" style={{ marginBottom: 10 }}>
                  <div className="msg-head">
                    <Avatar profile={m} />
                    <strong>{profileName(profiles, m.id)}</strong>
                    <span className="muted small">@{m.username}</span>
                    <span className="when">joined {formatDateTime(m.created_at)}</span>
                  </div>
                  <div className="muted small" style={{ margin: '6px 0' }}>
                    {[m.home_city, m.home_state].filter(Boolean).join(', ') || 'Location not given'}
                    {m.heard_about && <> · heard via {m.heard_about}</>}
                    {m.spot_interests && <> · spots {m.spot_interests}</>}
                    {m.rules_agreed_at ? ' · ✅ rules agreed' : ' · ⚠️ rules not recorded'}
                  </div>
                  {m.about && <div style={{ marginBottom: 8 }}>“{m.about}”</div>}
                  <div className="row">
                    <button type="button" className="btn btn-small btn-primary" disabled={approvalBusy === m.id}
                      onClick={() => void setApproval(m, 'approved')}>
                      ✅ Approve
                    </button>
                    <button type="button" className="btn btn-small btn-ghost" disabled={approvalBusy === m.id}
                      onClick={() => void setApproval(m, 'rejected')}>
                      Reject
                    </button>
                  </div>
                </div>
              ))}
              {rejectedMembers.length > 0 && (
                <>
                  <h3>Rejected</h3>
                  {rejectedMembers.map((m) => (
                    <div key={m.id} className="row" style={{ alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                      <Avatar profile={m} />
                      <span style={{ flex: 1, minWidth: 140 }}>
                        <strong>{profileName(profiles, m.id)}</strong>
                        <div className="muted small">@{m.username} · joined {formatDateTime(m.created_at)}</div>
                      </span>
                      <button type="button" className="btn btn-small" disabled={approvalBusy === m.id}
                        onClick={() => void setApproval(m, 'approved')}>
                        Approve after all
                      </button>
                    </div>
                  ))}
                </>
              )}
          </div>

          <div className="card">
            <h2>🏅 Admin — account types</h2>
            <p className="muted small">
              Set a member's badge: ★ Admin, 🎬 Contributor, 💛 Supporter or Member.
              Making someone Admin also gives them admin powers; you can't demote yourself.
            </p>
            <input
              type="search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search members by name or @username…"
              aria-label="Search members for account type"
              style={{ width: '100%', marginBottom: 10 }}
            />
            {!memberQuery && (
              <p className="muted small">Search above to find a member — only matches are shown.</p>
            )}
            {memberQuery && matchingMembers.length === 0 && (
              <p className="muted small">No members match “{memberSearch.trim()}”.</p>
            )}
            {memberSearch.includes('@') && matchingMembers.length === 0 && (
              <div style={{ marginBottom: 10 }}>
                <p className="muted small">
                  No profile for that email — if a sign-in account remains, delete it by email:
                </p>
                <button type="button" className="btn btn-small"
                  disabled={adminDeleteBusy === 'email'}
                  onClick={() => {
                    if (adminDeleteArmed === 'email') {
                      setAdminDeleteBusy('email');
                      setAdminDeleteMsg(null);
                      void callDeleteAccount({ targetUsername: memberSearch.trim() })
                        .then(() => {
                          setAdminDeleteMsg('Account deleted. Confirmation and exit-survey email sent to them; notice sent to you.');
                          setAdminDeleteArmed(null);
                        })
                        .catch((e) => setAdminDeleteMsg(e instanceof Error ? e.message : 'Deletion failed.'))
                        .finally(() => setAdminDeleteBusy(null));
                    } else setAdminDeleteArmed('email');
                  }}>
                  {adminDeleteBusy === 'email' ? 'Deleting…' : adminDeleteArmed === 'email' ? 'Tap again to delete' : 'Delete account by email'}
                </button>
              </div>
            )}
            {memberQuery && matchingMembers.length > 0 && (
              <p className="muted small">{matchingMembers.length} matching member{matchingMembers.length === 1 ? '' : 's'}:</p>
            )}
            {adminDeleteMsg && <p className="muted small" role="status">{adminDeleteMsg}</p>}
            {matchingMembers
              .map((m) => {
                const current = typeOverrides[m.id] ?? effectiveAccountType(m);
                return (
                  <div key={m.id} className="row" style={{ alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                    <Avatar profile={m} />
                    <span style={{ flex: 1, minWidth: 140 }}>
                      <strong>{profileName(profiles, m.id)}</strong>
                      <AccountBadge profile={{ ...m, account_type: current, is_admin: current === 'admin' }} />
                      <div className="muted small">@{m.username}</div>
                    </span>
                    <select
                      aria-label={`Account type for @${m.username}`}
                      value={current}
                      disabled={typeBusy === m.id || (m.id === me.id && current === 'admin')}
                      onChange={(e) => void setAccountType(m, e.target.value as AccountType)}
                      style={{ width: 'auto' }}
                    >
                      <option value="member">Member</option>
                      <option value="contributor">🎬 Contributor</option>
                      <option value="supporter">💛 Supporter</option>
                      <option value="admin">★ Admin</option>
                    </select>
                    {m.id !== me.id && current !== 'admin' && (
                      <button type="button" className="btn btn-small btn-danger"
                        disabled={adminDeleteBusy === m.id}
                        onClick={() => {
                          if (adminDeleteArmed === m.id) void adminDeleteMember(m);
                          else setAdminDeleteArmed(m.id);
                        }}>
                        {adminDeleteBusy === m.id ? 'Deleting…' : adminDeleteArmed === m.id ? 'Tap again to delete' : 'Delete'}
                      </button>
                    )}
                  </div>
                );
              })}
          </div>

          <div className="card">
            <h2>🎟️ Admin — invite codes</h2>
            <p className="muted small">
              Codes are now optional — anyone can join and wait for your approval above. A code
              skips the queue and approves instantly, so still send codes privately, never post them publicly.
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
