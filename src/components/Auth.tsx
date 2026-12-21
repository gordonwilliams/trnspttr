import { useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';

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
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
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
      </form>
    </section>
  );
}
