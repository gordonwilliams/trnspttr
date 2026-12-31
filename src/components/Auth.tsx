import { useEffect, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import Legal from './Legal';
import { sendPasswordResetEmail } from './PasswordForm';

const STATES = ['VIC', 'NSW', 'QLD', 'SA', 'WA', 'TAS', 'ACT', 'NT', 'Outside Australia'];
const HEARD = ['Facebook', 'YouTube', 'Friend', 'Other'];
const INTERESTS = ['Passenger', 'Freight', 'Heritage', 'Photography'];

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
  if (lower.includes('invite code is required')) {
    return 'Open sign-up is not switched on just yet — you will need an invite code from a member for now.';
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
  const [homeState, setHomeState] = useState('');
  const [homeCity, setHomeCity] = useState('');
  const [heardAbout, setHeardAbout] = useState('');
  const [interests, setInterests] = useState<string[]>([]);
  const [about, setAbout] = useState('');
  const [rulesAgreed, setRulesAgreed] = useState(false);
  const [honeypot, setHoneypot] = useState('');
  const [showRules, setShowRules] = useState(false);
  // Until the open-sign-up migration is applied the probe RPC does not
  // exist and invite codes stay required, so nothing breaks mid-rollout.
  const [openSignup, setOpenSignup] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    db()
      .rpc('open_signup_enabled')
      .then(({ data, error: err }) => {
        if (!cancelled && !err && data === true) setOpenSignup(true);
      });
    return () => { cancelled = true; };
  }, []);

  function toggleInterest(name: string, on: boolean) {
    setInterests((prev) => (on ? [...prev, name] : prev.filter((i) => i !== name)));
  }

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
        if (!rulesAgreed) {
          throw new Error('Please tick the box agreeing to the community rules and rail safety.');
        }
        const code = inviteCode.trim();
        if (!code && !openSignup) {
          throw new Error('Open sign-up is not switched on just yet — you will need an invite code from a member for now.');
        }
        if (code) {
          // Friendly pre-check; the database trigger enforces it for real.
          const { data: ok, error: rpcErr } = await supabase.rpc('validate_invite_code', {
            p_code: code,
          });
          if (rpcErr) throw rpcErr;
          if (!ok) throw new Error('That invite code is not valid, has expired, or has already been used.');
        }
        const { data, error: err } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: {
              invite_code: code.toUpperCase(),
              username: cleanUsername,
              display_name: displayName.trim(),
              home_state: homeState,
              home_city: homeCity.trim(),
              heard_about: heardAbout,
              spot_interests: interests.join(', '),
              about: about.trim(),
              rules_agreed: 'true',
              company_website: honeypot,
            },
          },
        });
        if (err) throw err;
        if (!data.session) {
          setNotice(code
            ? 'Account created. Check your email to confirm, then log in.'
            : 'Account created. Check your email to confirm, then log in — Gordon will approve your account before posting unlocks.');
          setMode('login');
        } else if (!code) {
          setNotice('Welcome aboard! Your account is awaiting Gordon’s approval — have a look around, posting unlocks once approved.');
        }
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function forgotPassword() {
    if (!email.trim()) {
      setError('Enter your email address above first, then tap “Forgot password?”.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await sendPasswordResetEmail(email);
      setNotice(
        'If that email has a TRNSPTTR account, a password reset link is on its way. Check your inbox (and spam folder), tap the link, and set a new password.',
      );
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
        {openSignup
          ? 'Anyone can join — tell us a little about yourself and Gordon will approve your account. Got an invite code? You will skip the queue.'
          : 'TRNSPTTR is invite-only while we get rolling. You will need an invite code from a member.'}
      </p>
      <div className="toggle-row" role="group" aria-label="Choose log in or sign up">
        <button type="button" className="btn" aria-pressed={mode === 'login'} onClick={() => setMode('login')}>
          Log in
        </button>
        <button type="button" className="btn" aria-pressed={mode === 'signup'} onClick={() => setMode('signup')}>
          {openSignup ? 'Sign up' : 'Sign up with invite'}
        </button>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {notice && <div className="notice" role="status">{notice}</div>}
      <form onSubmit={onSubmit}>
        {mode === 'signup' && (
          <>
            <label className="field">
              Invite code {openSignup && <span className="hint">Optional — with a code you are approved straight away. Without one, Gordon approves you first.</span>}
              <input type="text" required={!openSignup} value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} autoComplete="off" placeholder="e.g. FRIENDS-2026" />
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
            <div className="row" style={{ alignItems: 'flex-start' }}>
              <label className="field" style={{ flex: 1 }}>
                Home state
                <select value={homeState} onChange={(e) => setHomeState(e.target.value)}>
                  <option value="">Choose…</option>
                  {STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
              <label className="field" style={{ flex: 1 }}>
                Nearest city / town
                <input type="text" value={homeCity} onChange={(e) => setHomeCity(e.target.value)} maxLength={80} placeholder="e.g. Pakenham" />
              </label>
            </div>
            <label className="field">
              How did you hear about TRNSPTTR?
              <select value={heardAbout} onChange={(e) => setHeardAbout(e.target.value)}>
                <option value="">Choose…</option>
                {HEARD.map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </label>
            <div className="field">
              <span>What do you spot? <span className="hint">(optional)</span></span>
              <div className="row" style={{ flexWrap: 'wrap', gap: 12 }}>
                {INTERESTS.map((name) => (
                  <label key={name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <input
                      type="checkbox"
                      checked={interests.includes(name)}
                      onChange={(e) => toggleInterest(name, e.target.checked)}
                      style={{ width: 'auto' }}
                    />
                    {name}
                  </label>
                ))}
              </div>
            </div>
            <label className="field">
              Tell us about yourself <span className="hint">(optional — helps Gordon approve you; visible to members)</span>
              <textarea value={about} onChange={(e) => setAbout(e.target.value)} maxLength={500} rows={3} placeholder="e.g. Spotting V/Line and freight around Gippsland for 10 years…" />
            </label>
            {/* Honeypot: humans never see or fill this; bots do. */}
            <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}>
              <label>
                Company website
                <input type="text" tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} />
              </label>
            </div>
            <div className="field">
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <input
                  type="checkbox"
                  required
                  checked={rulesAgreed}
                  onChange={(e) => setRulesAgreed(e.target.checked)}
                  style={{ width: 'auto', marginTop: 3 }}
                />
                <span>
                  I agree to the{' '}
                  <button type="button" className="linklike" onClick={() => setShowRules(true)}>
                    community rules
                  </button>{' '}
                  and to spot safely and legally — never trespassing on rail corridors or putting
                  anyone at risk for a photo.
                </span>
              </label>
            </div>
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
        {mode === 'login' && (
          <button
            type="button"
            className="btn btn-ghost btn-block"
            style={{ marginTop: 8 }}
            disabled={busy}
            onClick={() => void forgotPassword()}
          >
            Forgot password?
          </button>
        )}
      </form>
      {showRules && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Community rules">
          <div className="modal">
            <Legal page="rules" />
            <button type="button" className="btn btn-primary btn-block" onClick={() => setShowRules(false)}>Close</button>
          </div>
        </div>
      )}
    </section>
  );
}
