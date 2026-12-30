import { useEffect, useRef, useState } from 'react';
import { db } from '../lib/supabase';
import type { Profile, ProfileMap } from '../lib/types';
import Avatar from './Avatar';
import AccountBadge from './AccountBadge';

interface GameScoreRow {
  user_id: string;
  best_score: number;
  best_rank: string | null;
  games_played: number;
  last_played_at: string | null;
}

interface SubmitResult {
  score: number;
  best_score: number;
  best_rank: string | null;
  games_played: number;
  previous_best: number | null;
  is_personal_best: boolean;
  is_new_overall_best: boolean;
  is_tied_overall_best: boolean;
  overall_best: number;
}

const GAME = 'vset-driver';
const MEDALS = ['🥇', '🥈', '🥉'];

export default function VSetDriverCard({
  me,
  profiles,
}: {
  me: Profile;
  profiles: ProfileMap;
}) {
  const [rows, setRows] = useState<GameScoreRow[] | null>(null);
  const [mine, setMine] = useState<GameScoreRow | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [started, setStarted] = useState(false);
  const [visible, setVisible] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastSubmitRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const submittingRef = useRef(false);

  async function load() {
    try {
      const supabase = db();
      const [topRes, mineRes] = await Promise.all([
        supabase
          .from('game_scores')
          .select('user_id, best_score, best_rank, games_played, last_played_at')
          .eq('game', GAME)
          .order('best_score', { ascending: false })
          .order('best_achieved_at', { ascending: true })
          .limit(10),
        supabase
          .from('game_scores')
          .select('user_id, best_score, best_rank, games_played, last_played_at')
          .eq('game', GAME)
          .eq('user_id', me.id)
          .maybeSingle(),
      ]);
      if (topRes.error) throw topRes.error;
      setRows((topRes.data ?? []) as GameScoreRow[]);
      setMine((mineRes.data as GameScoreRow | null) ?? null);
      setLoadError(false);
    } catch {
      setRows([]);
      setLoadError(true);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id]);

  // The simulator runs same-origin in the iframe below and posts its
  // debrief score here when a run arrives; we save it against the
  // signed-in member via the RPC (the database takes the member from
  // the login session, never from the message).
  useEffect(() => {
    async function onMessage(ev: MessageEvent) {
      if (ev.origin !== window.location.origin) return;
      if (iframeRef.current && ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as {
        type?: string;
        score?: unknown;
        rank?: unknown;
      } | null;
      if (!data || data.type !== 'trnspttr:vset-driver-score') return;
      const score = data.score;
      if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 100) return;
      const rank = typeof data.rank === 'string' ? data.rank.slice(0, 80) : null;

      const key = `${score}|${rank ?? ''}`;
      const now = Date.now();
      if (submittingRef.current) return;
      if (lastSubmitRef.current.key === key && now - lastSubmitRef.current.at < 15000) return;
      lastSubmitRef.current = { key, at: now };
      submittingRef.current = true;

      let message: string;
      try {
        const { data: result, error } = await db().rpc('submit_game_score', {
          p_game: GAME,
          p_score: score,
          p_rank: rank,
        });
        if (error) throw error;
        const r = result as SubmitResult;
        if (r.is_new_overall_best) {
          message = `🏆 New TRNSPTTR highest score — ${score}/100! Saved to the scoreboard.`;
        } else if (r.is_tied_overall_best) {
          message = `🏆 That ties the TRNSPTTR highest score (${score}/100)! Saved to the scoreboard.`;
        } else if (r.is_personal_best && r.previous_best === null) {
          message = `✅ Score saved — ${score}/100, your first on the scoreboard!`;
        } else if (r.is_personal_best) {
          message = `🎉 New personal best — ${score}/100 (was ${r.previous_best}). Saved to the scoreboard.`;
        } else {
          message = `✅ Score saved — ${score}/100. Your best remains ${r.best_score}/100.`;
        }
      } catch {
        message =
          '⚠️ Your score could not be saved this time — check your connection, then finish another run to record it.';
      } finally {
        submittingRef.current = false;
      }

      setNotice(message);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'trnspttr:vset-driver-score-saved', message },
        window.location.origin,
      );
      void load();
    }

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me.id]);

  function goFullscreen() {
    const el = iframeRef.current;
    if (el && el.requestFullscreen) {
      const p = el.requestFullscreen() as unknown as Promise<void> | undefined;
      p?.catch(() => undefined);
    }
  }

  function nameFor(userId: string): string {
    const p = profiles[userId];
    if (!p) return 'A spotter';
    return p.display_name || `@${p.username}`;
  }

  const top = rows && rows.length > 0 ? rows[0] : null;

  return (
    <div className="card">
      <h3>🚆 V-Set Driver — Blue Mountains</h3>
      <p className="muted small" style={{ margin: '4px 0' }}>
        Drive a V-Set from <strong>Katoomba to Lawson</strong> using Barrie&rsquo;s real driver&rsquo;s-view footage, embedded from Train Spotting with Barrie with his permission — every play is a view on his channel. Throttle and brake control the playback speed: mind the speed limits, stop in each station window (Leura, Wentworth Falls, Bullaburra, Lawson), open the doors and depart on the guard&rsquo;s right away. Overshoot and there&rsquo;s no reversing! Each completed run scores out of 100 and saves to the scoreboard automatically.
      </p>

      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      {rows === null ? (
        <p className="muted small">Loading the scoreboard…</p>
      ) : loadError ? (
        <p className="muted small">The scoreboard is unavailable right now — the game still plays.</p>
      ) : !top ? (
        <p className="muted small">🏆 No scores yet — be the first V-Set driver on the board!</p>
      ) : (
        <>
          <div className="game-top">
            <span aria-hidden="true" style={{ fontSize: '1.4rem' }}>🏆</span>
            <Avatar profile={profiles[top.user_id]} size="small" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{nameFor(top.user_id)}</strong><AccountBadge profile={profiles[top.user_id]} /> holds the highest score
              {top.best_rank && <div className="muted small">{top.best_rank}</div>}
            </div>
            <strong style={{ color: 'var(--signal)', whiteSpace: 'nowrap' }}>
              {top.best_score} / 100
            </strong>
          </div>

          <ol className="leaderboard" aria-label="V-Set Driver scoreboard">
            {rows.map((row, i) => (
              <li key={row.user_id}>
                <span className="place">{MEDALS[i] ?? i + 1}</span>
                <Avatar profile={profiles[row.user_id]} size="small" />
                <span className="who">
                  <strong>{nameFor(row.user_id)}</strong><AccountBadge profile={profiles[row.user_id]} />
                  {row.user_id === me.id && <span className="muted small"> (you)</span>}
                  <div className="muted small">
                    {row.best_rank ? `${row.best_rank} · ` : ''}
                    {row.games_played} run{row.games_played === 1 ? '' : 's'} completed
                  </div>
                </span>
                <span className="score">{row.best_score}</span>
              </li>
            ))}
          </ol>
        </>
      )}

      {!loadError && rows !== null && (
        <p className="muted small" style={{ margin: '6px 0' }}>
          {mine
            ? `Your best: ${mine.best_score} / 100${mine.best_rank ? ` · ${mine.best_rank}` : ''} · ${mine.games_played} run${mine.games_played === 1 ? '' : 's'} completed`
            : "Your best: you haven't completed a run yet — it will show here."}
        </p>
      )}

      {!started ? (
        <button
          type="button"
          className="btn btn-primary btn-block"
          onClick={() => {
            setStarted(true);
            setVisible(true);
          }}
        >
          ▶ Drive the V-Set
        </button>
      ) : (
        <>
          <div className="row-between" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setVisible((v) => !v)}
            >
              {visible ? 'Hide simulator' : 'Show simulator'}
            </button>
            <button type="button" className="btn btn-small" onClick={goFullscreen}>
              ⛶ Full screen
            </button>
          </div>
          <iframe
            ref={iframeRef}
            className="game-frame"
            style={{ display: visible ? 'block' : 'none' }}
            src="/games/vset-driver"
            title="V-Set Driver Simulator"
            allow="fullscreen"
            allowFullScreen
          />
          <p className="muted small" style={{ margin: '6px 0 0' }}>
            Tip: Full screen plays best on a phone — turn it sideways for the
            cab view. Finishing the run saves your score to the scoreboard
            automatically.
          </p>
        </>
      )}
    </div>
  );
}
