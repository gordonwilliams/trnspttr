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

const GAME = 'coupling-up';
const MEDALS = ['🥇', '🥈', '🥉'];
const SCENE_LABELS: Record<string, string> = {
  hall: 'Booking Hall',
  cafe: 'Station Café',
  platform: 'Platform 1',
  signal: 'Signal Box',
  pub: "The Shunter's Arms",
  bridge: 'Footbridge',
  siding: 'Heritage Siding',
};

interface SaveInfo {
  score: number | null;
  scene: string | null;
  updated_at: string | null;
}

export default function GameCard({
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
  const [saveInfo, setSaveInfo] = useState<SaveInfo | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const lastSubmitRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const submittingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<Record<string, unknown> | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  async function load() {
    try {
      const supabase = db();
      const [topRes, mineRes, saveRes] = await Promise.all([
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
        supabase
          .from('game_saves')
          .select('score, scene, updated_at')
          .eq('game', GAME)
          .eq('user_id', me.id)
          .maybeSingle(),
      ]);
      if (topRes.error) throw topRes.error;
      setRows((topRes.data ?? []) as GameScoreRow[]);
      setMine((mineRes.data as GameScoreRow | null) ?? null);
      if (!saveRes.error) {
        setSaveInfo((saveRes.data as SaveInfo | null) ?? null);
      }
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

  // Autosave plumbing: the game posts its state about once a second when it
  // changes; we debounce and upsert it against the signed-in member (RLS
  // only allows a member to touch their own save). Save operations are
  // serialised so a clear can never be overtaken by an earlier autosave.
  function enqueueSaveOp(op: () => Promise<void>) {
    saveQueueRef.current = saveQueueRef.current.then(op).catch(() => undefined);
  }

  function cancelPendingAutosave() {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveRef.current = null;
  }

  function scheduleAutosave(state: Record<string, unknown>) {
    pendingSaveRef.current = state;
    if (saveTimerRef.current !== null) return;
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      const pending = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (!pending) return;
      enqueueSaveOp(async () => {
        const score =
          typeof pending.score === 'number' ? Math.round(pending.score) : null;
        const scene = typeof pending.scene === 'string' ? pending.scene : null;
        const updatedAt = new Date().toISOString();
        const { error } = await db()
          .from('game_saves')
          .upsert(
            {
              user_id: me.id,
              game: GAME,
              state: pending,
              score,
              scene,
              updated_at: updatedAt,
            },
            { onConflict: 'user_id,game' },
          );
        if (!error) setSaveInfo({ score, scene, updated_at: updatedAt });
      });
    }, 500);
  }

  function clearSavedGame() {
    cancelPendingAutosave();
    enqueueSaveOp(async () => {
      const { error } = await db()
        .from('game_saves')
        .delete()
        .eq('user_id', me.id)
        .eq('game', GAME);
      if (!error) setSaveInfo(null);
    });
  }

  async function sendSaveToGame() {
    let save: unknown = null;
    try {
      const { data, error } = await db()
        .from('game_saves')
        .select('state, score, scene, updated_at')
        .eq('game', GAME)
        .eq('user_id', me.id)
        .maybeSingle();
      if (!error && data) {
        save = data;
        setSaveInfo({
          score: data.score as number | null,
          scene: data.scene as string | null,
          updated_at: data.updated_at as string | null,
        });
      } else if (!error) {
        setSaveInfo(null);
      }
    } catch {
      save = null;
    }
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'trnspttr:coupling-up-save-state', save },
      window.location.origin,
    );
  }

  // The game runs same-origin in the iframe below and posts its final score
  // here; we save it against the signed-in member via the RPC (the database
  // takes the member from the login session, never from the message). It
  // also posts autosaves and asks for any saved evening on load.
  useEffect(() => {
    async function onMessage(ev: MessageEvent) {
      if (ev.origin !== window.location.origin) return;
      if (iframeRef.current && ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data as {
        type?: string;
        score?: unknown;
        rank?: unknown;
        state?: unknown;
      } | null;
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'trnspttr:coupling-up-ready') {
        void sendSaveToGame();
        return;
      }
      if (data.type === 'trnspttr:coupling-up-autosave') {
        const state = data.state;
        if (
          state &&
          typeof state === 'object' &&
          !Array.isArray(state) &&
          typeof (state as Record<string, unknown>).scene === 'string' &&
          ((state as Record<string, unknown>).scene as string) in SCENE_LABELS &&
          typeof (state as Record<string, unknown>).score === 'number' &&
          JSON.stringify(state).length <= 60000
        ) {
          scheduleAutosave(state as Record<string, unknown>);
        }
        return;
      }
      if (data.type === 'trnspttr:coupling-up-clear-save') {
        clearSavedGame();
        return;
      }
      if (data.type !== 'trnspttr:coupling-up-score') return;
      const score = data.score;
      if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 250) return;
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
        // The evening is finished and scored, so the autosave has done its
        // job. (On a failed submit we keep it, so resuming lets them retry
        // the finale.)
        clearSavedGame();
        const r = result as SubmitResult;
        if (r.is_new_overall_best) {
          message = `🏆 New TRNSPTTR highest score — ${score}/250! Saved to the leaderboard.`;
        } else if (r.is_tied_overall_best) {
          message = `🏆 That ties the TRNSPTTR highest score (${score}/250)! Saved to the leaderboard.`;
        } else if (r.is_personal_best && r.previous_best === null) {
          message = `✅ Score saved — ${score}/250, your first on the leaderboard!`;
        } else if (r.is_personal_best) {
          message = `🎉 New personal best — ${score}/250 (was ${r.previous_best}). Saved to the leaderboard.`;
        } else {
          message = `✅ Score saved — ${score}/250. Your best remains ${r.best_score}/250.`;
        }
      } catch {
        message =
          '⚠️ Your score could not be saved this time — check your connection, then finish another run to record it.';
      } finally {
        submittingRef.current = false;
      }

      setNotice(message);
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'trnspttr:coupling-up-score-saved', message },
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
      <h3>🎮 Coupling Up</h3>
      <p className="muted small" style={{ margin: '4px 0' }}>
        <strong>Coupling Up: A Train Spotter&rsquo;s Evening.</strong> Guide Barry Buffer
        through Much Coupling station — fill the notebook, mind the station cat, and
        photograph the Midnight Duchess. Score out of 250; finishing the evening saves
        your score to the leaderboard automatically. Your evening also{' '}
        <strong>autosaves to your account</strong> as you play, so you can stop
        mid-game and resume where Barry left off — even on another device.
      </p>

      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}

      {rows === null ? (
        <p className="muted small">Loading the leaderboard…</p>
      ) : loadError ? (
        <p className="muted small">The leaderboard is unavailable right now — the game still plays.</p>
      ) : !top ? (
        <p className="muted small">🏆 No scores yet — be the first to couple up!</p>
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
              {top.best_score} / 250
            </strong>
          </div>

          <ol className="leaderboard" aria-label="Coupling Up leaderboard">
            {rows.map((row, i) => (
              <li key={row.user_id}>
                <span className="place">{MEDALS[i] ?? i + 1}</span>
                <Avatar profile={profiles[row.user_id]} size="small" />
                <span className="who">
                  <strong>{nameFor(row.user_id)}</strong><AccountBadge profile={profiles[row.user_id]} />
                  {row.user_id === me.id && <span className="muted small"> (you)</span>}
                  <div className="muted small">
                    {row.best_rank ? `${row.best_rank} · ` : ''}
                    {row.games_played} game{row.games_played === 1 ? '' : 's'} played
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
            ? `Your best: ${mine.best_score} / 250${mine.best_rank ? ` · ${mine.best_rank}` : ''} · ${mine.games_played} game${mine.games_played === 1 ? '' : 's'} played`
            : "Your best: you haven't finished a run yet — it will show here."}
        </p>
      )}

      {saveInfo && !started && (
        <p className="muted small" style={{ margin: '6px 0' }}>
          💾 Saved evening in progress
          {saveInfo.scene && SCENE_LABELS[saveInfo.scene]
            ? ` at ${SCENE_LABELS[saveInfo.scene]}`
            : ''}
          {typeof saveInfo.score === 'number' ? ` · score ${saveInfo.score} / 250` : ''}
          {saveInfo.updated_at
            ? ` · saved ${new Date(saveInfo.updated_at).toLocaleString('en-AU', {
                day: 'numeric',
                month: 'short',
                hour: 'numeric',
                minute: '2-digit',
              })}`
            : ''}
          . Tap Resume to pick up where Barry left off.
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
          {saveInfo ? '▶ Resume Coupling Up' : '▶ Play Coupling Up'}
        </button>
      ) : (
        <>
          <div className="row-between" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setVisible((v) => !v)}
            >
              {visible ? 'Hide game' : 'Show game'}
            </button>
            <button type="button" className="btn btn-small" onClick={goFullscreen}>
              ⛶ Full screen
            </button>
          </div>
          <iframe
            ref={iframeRef}
            className="game-frame"
            style={{ display: visible ? 'block' : 'none' }}
            src="/games/coupling-up"
            title="Coupling Up — A Train Spotter's Evening"
            allow="fullscreen"
            allowFullScreen
          />
          <p className="muted small" style={{ margin: '6px 0 0' }}>
            Tip: Full screen plays best on a phone. Your evening autosaves as you
            play — stop any time and resume from here, no codes to copy. Finishing
            saves your score to the leaderboard automatically too.
          </p>
        </>
      )}
    </div>
  );
}
