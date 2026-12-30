import { useEffect, useState, type FormEvent } from 'react';
import { db } from '../lib/supabase';
import {
  formatDateTime, isApproved, profileName,
  type CommentRow, type Profile, type ProfileMap, type Sighting,
} from '../lib/types';
import Avatar from './Avatar';
import AccountBadge from './AccountBadge';
import PhotoViewer from './PhotoViewer';
import MapView from './MapView';
import LikeButton from './LikeButton';
import { renderTagged, useTagAutocomplete } from './Tagging';

interface Props {
  sighting: Sighting;
  me: Profile;
  profiles: ProfileMap;
  onBack: () => void;
  onEdit: (sighting: Sighting) => void;
  onDeleted: () => void;
  onReport: (contentType: 'sighting' | 'comment', contentId: string) => void;
  likeCount: number;
  liked: boolean;
  onLikeChange: (sightingId: string, liked: boolean) => void;
  onCommentCountChange?: (sightingId: string, delta: number) => void;
}

export default function SightingDetail({ sighting, me, profiles, onBack, onEdit, onDeleted, onReport, likeCount, liked, onLikeChange, onCommentCountChange }: Props) {
  const [comments, setComments] = useState<CommentRow[]>([]);
  const [commentLikeCounts, setCommentLikeCounts] = useState<Record<string, number>>({});
  const [myCommentLikes, setMyCommentLikes] = useState<Set<string>>(new Set());
  const [body, setBody] = useState('');
  const tagging = useTagAutocomplete(body, setBody, me.id, profiles);
  const [error, setError] = useState<string | null>(null);
  const mine = sighting.user_id === me.id;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data, error: err } = await db()
        .from('comments')
        .select('*')
        .eq('sighting_id', sighting.id)
        .order('created_at', { ascending: true });
      if (cancelled) return;
      if (err) { setError(err.message); return; }
      const rows = (data ?? []) as CommentRow[];
      setComments(rows);
      if (rows.length) {
        const { data: likes } = await db()
          .from('comment_likes')
          .select('comment_id, user_id')
          .in('comment_id', rows.map((r) => r.id));
        if (cancelled) return;
        const counts: Record<string, number> = {};
        const mine = new Set<string>();
        for (const l of likes ?? []) {
          counts[l.comment_id as string] = (counts[l.comment_id as string] ?? 0) + 1;
          if (l.user_id === me.id) mine.add(l.comment_id as string);
        }
        setCommentLikeCounts(counts);
        setMyCommentLikes(mine);
      }
    })();
    return () => { cancelled = true; };
  }, [sighting.id, me.id]);

  async function addComment(e: FormEvent) {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    setBody('');
    const { data, error: err } = await db()
      .from('comments')
      .insert({ sighting_id: sighting.id, user_id: me.id, body: text.slice(0, 1000) })
      .select('*')
      .single();
    if (err) { setError(err.message); setBody(text); }
    else if (data) { setComments((prev) => [...prev, data as CommentRow]); onCommentCountChange?.(sighting.id, 1); }
  }

  async function toggleCommentLike(commentId: string) {
    const liked = myCommentLikes.has(commentId);
    // Optimistic update, reverted if the write fails.
    setMyCommentLikes((prev) => {
      const next = new Set(prev);
      if (liked) next.delete(commentId); else next.add(commentId);
      return next;
    });
    setCommentLikeCounts((prev) => ({
      ...prev,
      [commentId]: Math.max(0, (prev[commentId] ?? 0) + (liked ? -1 : 1)),
    }));
    const { error: err } = liked
      ? await db().from('comment_likes').delete().eq('comment_id', commentId).eq('user_id', me.id)
      : await db().from('comment_likes').insert({ comment_id: commentId, user_id: me.id });
    if (err) {
      setError(err.message);
      setMyCommentLikes((prev) => {
        const next = new Set(prev);
        if (liked) next.add(commentId); else next.delete(commentId);
        return next;
      });
      setCommentLikeCounts((prev) => ({
        ...prev,
        [commentId]: Math.max(0, (prev[commentId] ?? 0) + (liked ? 1 : -1)),
      }));
    }
  }

  async function deleteComment(id: string) {
    if (!window.confirm('Delete this comment?')) return;
    const { error: err } = await db().from('comments').delete().eq('id', id);
    if (err) setError(err.message);
    else { setComments((prev) => prev.filter((c) => c.id !== id)); onCommentCountChange?.(sighting.id, -1); }
  }

  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [viewing, setViewing] = useState(false);

  async function share() {
    const url = `${window.location.origin}/s/${sighting.id}`;
    const text = `${sighting.title}${sighting.location_name ? ` at ${sighting.location_name}` : ''} — spotted on TRNSPTTR 🚂`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'TRNSPTTR sighting', text, url });
      } else {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        setShareNotice('Link copied — paste it anywhere to share this sighting.');
      }
    } catch {
      // User cancelled the share sheet; nothing to do.
    }
  }

  async function deleteSighting() {
    if (!window.confirm('Delete this sighting and its photo? This cannot be undone.')) return;
    const supabase = db();
    const { error: err } = await supabase.from('sightings').delete().eq('id', sighting.id);
    if (err) { setError(err.message); return; }
    await supabase.storage.from('sighting-photos').remove([sighting.photo_path]).catch(() => undefined);
    onDeleted();
  }

  return (
    <section aria-label="Sighting details">
      <div className="row-between" style={{ margin: '10px 0' }}>
        <button type="button" className="btn btn-small" onClick={onBack}>← Back</button>
        <div className="row">
          <button type="button" className="btn btn-small" onClick={() => void share()}>🔗 Share</button>
          {mine && <button type="button" className="btn btn-small" onClick={() => onEdit(sighting)}>Edit</button>}
          {(mine || me.is_admin) && (
            <button type="button" className="btn btn-small btn-danger" onClick={() => void deleteSighting()}>Delete</button>
          )}
          {!mine && isApproved(me) && (
            <button type="button" className="btn btn-small btn-ghost" onClick={() => onReport('sighting', sighting.id)}>Report</button>
          )}
        </div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {shareNotice && <div className="notice" role="status">{shareNotice}</div>}
      <div style={{ margin: '8px 0' }}>
        <LikeButton sightingId={sighting.id} meId={me.id} count={likeCount} liked={liked} onChange={onLikeChange} disabled={!isApproved(me)} />
      </div>
      {sighting.photoUrl && sighting.media_type === 'video' && (
        <video className="detail-photo" src={sighting.photoUrl} controls playsInline />
      )}
      {sighting.photoUrl && sighting.media_type !== 'video' && (
        <div className="detail-photo-wrap">
          <img
            className="detail-photo"
            src={sighting.photoUrl}
            alt={sighting.title}
            title="Tap to view fullscreen"
            onClick={() => setViewing(true)}
          />
          <span className="detail-photo-zoom-hint" aria-hidden="true">🔍 Tap to zoom</span>
        </div>
      )}
      {viewing && sighting.photoUrl && (
        <PhotoViewer
          src={sighting.photoUrl}
          alt={sighting.title}
          caption={`${sighting.title} · ${profileName(profiles, sighting.user_id)}${sighting.location_name ? ` · ${sighting.location_name}` : ''}`}
          onClose={() => setViewing(false)}
        />
      )}
      <div className="card">
        <h2 style={{ marginBottom: 6 }}>{sighting.title}</h2>
        <div>
          {sighting.loco && <span className="pill pill-signal">{sighting.loco}</span>}
          {sighting.is_approximate && <span className="pill pill-green">Approximate location</span>}
        </div>
        <p className="muted">
          Spotted by <Avatar profile={profiles[sighting.user_id]} /> <strong>{profileName(profiles, sighting.user_id)}</strong><AccountBadge profile={profiles[sighting.user_id]} />
          {sighting.location_name && <> at {sighting.location_name}</>}
          {' · '}{formatDateTime(sighting.spotted_at)}
        </p>
        {sighting.description && <p>{sighting.description}</p>}
      </div>
      <MapView sightings={[sighting]} className="map" />
      <div className="card">
        <h3>Comments</h3>
        {comments.length === 0 && <p className="muted">No comments yet. Nice shot? Say so!</p>}
        {comments.map((c) => (
          <div className="comment" key={c.id}>
            <div className="msg-head">
              <Avatar profile={profiles[c.user_id]} /> <strong>{profileName(profiles, c.user_id)}</strong><AccountBadge profile={profiles[c.user_id]} />
              <span className="when">{formatDateTime(c.created_at)}</span>
              {(c.user_id === me.id || me.is_admin) && (
                <button type="button" className="btn btn-small btn-ghost" onClick={() => void deleteComment(c.id)}>Delete</button>
              )}
              {c.user_id !== me.id && isApproved(me) && (
                <button type="button" className="btn btn-small btn-ghost" onClick={() => onReport('comment', c.id)}>Report</button>
              )}
            </div>
            <div>{renderTagged(c.body, profiles)}</div>
            <div style={{ marginTop: 6 }}>
              <button
                type="button"
                className={`like-btn like-btn-small${myCommentLikes.has(c.id) ? ' liked' : ''}`}
                aria-pressed={myCommentLikes.has(c.id)}
                aria-label={myCommentLikes.has(c.id) ? 'Unlike this comment' : 'Like this comment'}
                disabled={!isApproved(me)}
                title={!isApproved(me) ? 'Likes unlock once your account is approved' : undefined}
                onClick={() => void toggleCommentLike(c.id)}
              >
                {myCommentLikes.has(c.id) ? '❤️' : '🤍'} {commentLikeCounts[c.id] ?? 0}
              </button>
            </div>
          </div>
        ))}
        {isApproved(me) ? (
          <form className="comment-form tag-wrap" onSubmit={addComment}>
            {tagging.dropdown}
            {tagging.chips}
            <input type="text" value={body} onChange={(e) => tagging.onChange(e.target.value)} placeholder="Add a comment… (@ to tag)" maxLength={1000} aria-label="Add a comment" />
            <button type="submit" className="btn btn-primary" disabled={!body.trim()}>Post</button>
          </form>
        ) : (
          <p className="muted small">💬 Commenting unlocks once Gordon approves your account.</p>
        )}
      </div>
    </section>
  );
}
