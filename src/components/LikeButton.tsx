import { useState } from 'react';
import { db } from '../lib/supabase';

interface Props {
  sightingId: string;
  meId: string;
  count: number;
  liked: boolean;
  onChange: (sightingId: string, liked: boolean) => void;
}

export default function LikeButton({ sightingId, meId, count, liked, onChange }: Props) {
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    const next = !liked;
    onChange(sightingId, next); // optimistic
    const supabase = db();
    const { error } = next
      ? await supabase.from('sighting_likes').insert({ sighting_id: sightingId, user_id: meId })
      : await supabase.from('sighting_likes').delete().eq('sighting_id', sightingId).eq('user_id', meId);
    if (error) onChange(sightingId, liked); // revert
    setBusy(false);
  }

  return (
    <button
      type="button"
      className={`like-btn${liked ? ' liked' : ''}`}
      onClick={(e) => void toggle(e)}
      aria-pressed={liked}
      aria-label={liked ? 'Unlike this sighting' : 'Like this sighting'}
    >
      {liked ? '❤️' : '🤍'} {count}
    </button>
  );
}
