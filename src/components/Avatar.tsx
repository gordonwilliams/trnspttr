import type { Profile } from '../lib/types';

export default function Avatar({
  profile,
  size = 'small',
}: {
  profile?: Profile | null;
  size?: 'tiny' | 'small' | 'large';
}) {
  const name = profile?.display_name || profile?.username || 'Spotter';
  if (profile?.avatarUrl) {
    return (
      <img
        className={`avatar avatar-${size}`}
        src={profile.avatarUrl}
        alt={`${name}'s profile picture`}
        loading="lazy"
      />
    );
  }
  return (
    <span className={`avatar avatar-${size} avatar-fallback`} aria-hidden="true">
      {name.trim().charAt(0).toUpperCase() || '🚂'}
    </span>
  );
}
