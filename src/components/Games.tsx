import GameCard from './GameCard';
import PuffingBillyCard from './PuffingBillyCard';
import type { Profile, ProfileMap } from '../lib/types';

export default function Games({ me, profiles }: { me: Profile; profiles: ProfileMap }) {
  return (
    <section aria-label="Games">
      <div className="card">
        <h2>🎮 Games</h2>
        <p className="muted small">
          Train-spotting games for members, with leaderboards. Your best scores and
          saved games live on your account.
        </p>
      </div>

      <PuffingBillyCard me={me} profiles={profiles} />

      <GameCard me={me} profiles={profiles} />

      <p className="muted small" style={{ textAlign: 'center', margin: '18px 0 6px' }}>
        🚂 Check back for new games to be added in future!
      </p>
    </section>
  );
}
