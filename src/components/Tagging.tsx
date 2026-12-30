import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../lib/supabase';
import type { ProfileMap } from '../lib/types';

interface TagCandidate {
  id: string;
  username: string;
  display_name: string;
}

// @mention autocomplete for chat/comments. Anyone approved can be tagged;
// only members who opted in (Profile -> "Allow members to tag me") are
// notified (enforced by the DB trigger). Opted-in tags render blue.
export function useTagAutocomplete(
  value: string,
  setValue: (v: string) => void,
  meId: string,
  profiles?: ProfileMap,
) {
  const [candidates, setCandidates] = useState<TagCandidate[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  function onChange(next: string) {
    setValue(next);
    const match = /(?:^|\s)@([a-z0-9_]{0,24})$/i.exec(next);
    setQuery(match ? match[1].toLowerCase() : null);
  }

  useEffect(() => {
    if (query === null) {
      setCandidates([]);
      setSearched(false);
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void (async () => {
        let q = db()
          .from('profiles')
          .select('id, username, display_name')
          .eq('approval_status', 'approved')
          .neq('id', meId)
          .limit(6);
        if (query) q = q.or(`username.ilike.${query}%,display_name.ilike.%${query}%`);
        const { data } = await q;
        setCandidates((data ?? []) as TagCandidate[]);
        setSearched(true);
      })();
    }, 180);
    return () => window.clearTimeout(timer.current);
  }, [query, meId]);

  function pick(c: TagCandidate) {
    setValue(value.replace(/@([a-z0-9_]{0,24})$/i, `@${c.username} `));
    setQuery(null);
    setCandidates([]);
  }

  const tags = [...new Set(
    [...value.matchAll(/@([a-z0-9_]{3,24})/gi)].map((m) => m[1].toLowerCase()),
  )];
  const chips: ReactNode = tags.length > 0 ? (
    <div className="tag-chips" aria-label="Members you are tagging">
      {tags.map((t) => {
        const prof = profiles ? Object.values(profiles).find((x) => x.username === t) : undefined;
        return <span key={t} className={prof?.allow_tags ? 'tag-chip' : 'tag-chip tag-chip-plain'}>@{t}</span>;
      })}
    </div>
  ) : null;

  const dropdown: ReactNode = query !== null && candidates.length > 0 ? (
    <div className="tag-dropdown" role="listbox" aria-label="Tag a member"
      style={tags.length ? { bottom: 'calc(100% + 46px)' } : undefined}>
      {candidates.map((c) => (
        <button
          key={c.id}
          type="button"
          className="tag-option"
          onMouseDown={(e) => { e.preventDefault(); pick(c); }}
          onTouchStart={(e) => { e.preventDefault(); pick(c); }}
        >
          <strong>@{c.username}</strong>
          {c.display_name && c.display_name !== c.username && (
            <span className="muted"> {c.display_name}</span>
          )}
        </button>
      ))}
    </div>
  ) : query !== null && searched ? (
    <div className="tag-dropdown" role="status"
      style={tags.length ? { bottom: 'calc(100% + 46px)' } : undefined}>
      <div className="tag-empty">
        No members match that name.
      </div>
    </div>
  ) : null;

  return { onChange, dropdown, chips };
}

// Highlight @usernames: blue when that member opted in to tag
// notifications, usual text colour otherwise.
export function renderTagged(body: string, profiles: ProfileMap): ReactNode {
  if (!body.includes('@')) return body;
  const byUsername = new Map(
    Object.values(profiles).map((p) => [p.username, p]),
  );
  const parts = body.split(/(@[a-z0-9_]{3,24})/gi);
  return parts.map((part, i) => {
    const uname = part.startsWith('@') ? part.slice(1).toLowerCase() : null;
    const prof = uname ? byUsername.get(uname) : undefined;
    if (!prof) return part;
    return prof.allow_tags
      ? <span key={i} className="tag-mention">{part}</span>
      : <span key={i} className="tag-mention-plain">{part}</span>;
  });
}
