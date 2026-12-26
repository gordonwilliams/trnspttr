import { useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';

/** Turn raw Supabase Auth errors into something a new member can act on. */
function friendlyError(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  const lower = message.toLowerCase();
  if (lower.includes('error sending') || lower.includes('sending confirmation')) {
    return 'We could not send your confirmation email just now. Please wait a few minutes and try signing up again — your invite code stays valid. If it keeps failing, let the member who invited you know.';
  }
  if (lower.includes('rate limit')) {
    return 'Confirmation emails are temporarily rate-limited. Wait a few minutes and try again — or if you already signed up, check your inbox (and spam folder) for the confirmation email, then log in.';
  }
  if (lower.includes('already registered') || lower.includes('already exists')) {
    return 'That email already has an account. Try logging in — if you never confirmed your email, use “Resend confirmation email” on the Log in tab.';
  }
  if (lower.includes('not confirmed')) {
    return 'Your email address is not confirmed yet. Check your inbox (and spam folder) for the confirmation email, or resend it below.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'That email and password do not match an account. Check both and try again.';
  }
  return message || 'Something went wrong. Please try again.';
}

export default function Auth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const supabase = db();
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password });
        if (err) throw err;
      } else {
        const cleanUsername = username.trim().toLowerCase();
        if (!/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
          throw new Error('Username must be 3–24 characters: lowercase letters, numbers or underscores.');
        }
        // Friendly pre-check; the database trigger enforces it for real.
        const { data: ok, error: rpcErr } = await supabase.rpc('validate_invite_code', {
          p_code: inviteCode.trim(),
        });
        if (rpcErr) throw rpcErr;
        if (!ok) throw new Error('That invite code is not valid, has expired, or has already been used.');
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: {
              invite_code: inviteCode.trim().toUpperCase(),
              username: cleanUsername,
              display_name: displayName.trim(),
            },
          },
        });
        if (err) throw err;
        if (!data.session) {
          setNotice('Account created. Check your email to confirm, then log in.');
          setMode('login');
        }
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function resendConfirmation() {
    if (!email.trim()) {
      setError('Enter your email address above first, then tap resend.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { error: err } = await db().auth.resend({
        type: 'signup',
        email: email.trim(),
        options: { emailRedirectTo: `${window.location.origin}/` },
      });
      if (err) throw err;
      setNotice(
        'If that email has an unconfirmed account, a fresh confirmation email is on its way. Check your inbox and spam folder, then log in.',
      );
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card" aria-label="Log in or sign up">
      <h2>{mode === 'login' ? 'Welcome back, spotter' : 'Join TRNSPTTR'}</h2>
      <p className="muted">
        TRNSPTTR is invite-only while we get rolling. {mode === 'signup' && 'You will need an invite code from a member.'}
      </p>
      <div className="toggle-row" role="group" aria-label="Choose log in or sign up">
        <button type="button" className="btn" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
          Log in
        </button>
        <button type="button" className="btn" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
          Sign up with invite
        </button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <form onSubmit={onSubmit}>
        {mode === 'signup' && (
          <>
            <label className="field">
              Invite code
              <input type="text" required value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" placeholder="e.g. FRIENDS-2026" />
            </label>
            <label className="field">
              Username
              <span className="hint">3–24 lowercase letters, numbers or underscores. This is your public handle.</span>
              <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" placeholder="e.g. gordon_spots" />
            </label>
            <label className="field">
              Display name
              <input type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoComplete="name" placeholder="e.g. Gordon" maxLength={60} />
            </label>
          </>
        )}
        <label className="field">
          Email
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </label>
        <label className="field">
          Password
          <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
        </label>
        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
          {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}
        </button>
        {mode === 'login' && (
          <button
            type="button"
            className="btn btn-ghost btn-block"
            style={{ marginTop: 8 }}
            disabled={busy}
            onClick={() => void resendConfirmation()}
          >
            Resend confirmation email
          </button>
        )}
      </form>
    </section>
  );
}
