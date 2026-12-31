import { useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';

/** Send a Supabase password-reset email; the link lands back here and
 *  App shows the set-new-password form on the PASSWORD_RECOVERY event. */
export async function sendPasswordResetEmail(email: string): Promise<void> {
  const { error } = await db().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: `${window.location.origin}/`,
  });
  if (error) throw error;
}

function friendly(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  const lower = message.toLowerCase();
  if (lower.includes('invalid login credentials')) {
    return 'That current password does not match your account. Check it and try again — or use the reset email link below.';
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many attempts just now. Wait a few minutes and try again.';
  }
  if (lower.includes('same password') || lower.includes('different from the old')) {
    return 'Your new password needs to be different from your current one.';
  }
  if (lower.includes('weak') || lower.includes('at least')) {
    return 'That password is too short or too weak — use at least 8 characters.';
  }
  return message || 'Something went wrong. Please try again.';
}

interface Props {
  /** Profile change asks for the current password first; the emailed
   *  reset link already proves identity, so recovery skips it. */
  requireCurrent: boolean;
  submitLabel: string;
  onDone?: () => void;
}

export default function PasswordForm({ requireCurrent, submitLabel, onDone }: Props) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (next.length < 8) {
      setError('New password needs at least 8 characters.');
      return;
    }
    if (next !== confirm) {
      setError('New password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      const supabase = db();
      if (requireCurrent) {
        const { data: userData } = await supabase.auth.getUser();
        const email = userData.user?.email;
        if (!email) throw new Error('Could not find your account email. Log out and back in, then try again.');
        const { error: reauthErr } = await supabase.auth.signInWithPassword({ email, password: current });
        if (reauthErr) throw reauthErr;
      }
      const { error: err } = await supabase.auth.updateUser({ password: next });
      if (err) throw err;
      setCurrent('');
      setNext('');
      setConfirm('');
      setNotice('Password updated. Use your new password next time you log in.');
      onDone?.();
    } catch (err) {
      setError(friendly(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit}>
      {requireCurrent && (
        <label className="field">
          Current password
          <input type="password" required value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
        </label>
      )}
      <label className="field">
        New password
        <span className="hint">At least 8 characters.</span>
        <input type="password" required minLength={8} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
      </label>
      <label className="field">
        Confirm new password
        <input type="password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
      </label>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? 'Please wait…' : submitLabel}
      </button>
    </form>
  );
}
