import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../lib/supabase';
import type { ProfileMap } from '../lib/types';

interface TagCandidate {
  id: string;
  username: string;
  display_name: string;
}

// @mention autocomplete for chat/comments. Only members who opted in
// (Profile -> "Allow members to tag me") are listed or notified.
export function useTagAutocomplete(
  value: string,
  setValue: (v: string) => void,
  meId: string,
) {
  const [candidates, setCandidates] = useState<TagCandidate[]>([]);
  const [query, setQuery] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  function onChange(next: string) {
    setValue(next);
    const match = /(?:^|\s)@([a-z0-9_]{0,24})$/i.exec(next);
    setQuery(match ? match[1].toLowerCase() : null);
  }

  useEffect(() => {
    if (query === null) {
      setCandidates([]);
      return;
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void (async () => {
        let q = db()
          .from('profiles')
          .select('id, username, display_name')
          .eq('allow_tags', true)
          .eq('approval_status', 'approved')
          .neq('id', meId)
          .limit(6);
        if (query) q = q.or(`username.ilike.${query}%,display_name.ilike.%${query}%`);
        const { data } = await q;
        setCandidates((data ?? []) as TagCandidate[]);
      })();
    }, 180);
    return () => window.clearTimeout(timer.current);
  }, [query, meId]);

  function pick(c: TagCandidate) {
    setValue(value.replace(/@([a-z0-9_]{0,24})$/i, `@${c.username} `));
    setQuery(null);
    setCandidates([]);
  }

  const dropdown: ReactNode = query !== null && candidates.length > 0 ? (
    <div className="tag-dropdown" role="listbox" aria-label="Tag a member">
      {candidates.map((c) => (
        <button
          key={c.id}
          type="button"
          className="tag-option"
          onMouseDown={(e) => { e.preventDefault(); pick(c); }}
        >
          <strong>@{c.username}</strong>
          {c.display_name && c.display_name !== c.username && (
            <span className="muted"> {c.display_name}</span>
          )}
        </button>
      ))}
    </div>
  ) : null;

  return { onChange, dropdown };
}

// Highlight @usernames that belong to opted-in members.
export function renderTagged(body: string, profiles: ProfileMap): ReactNode {
  const taggable = new Set(
    Object.values(profiles)
      .filter((p) => p.allow_tags)
      .map((p) => p.username),
  );
  if (!taggable.size || !body.includes('@')) return body;
  const parts = body.split(/(@[a-z0-9_]{3,24})/gi);
  return parts.map((part, i) => {
    const uname = part.startsWith('@') ? part.slice(1).toLowerCase() : null;
    return uname && taggable.has(uname)
      ? <span key={i} className="tag-mention">{part}</span>
      : part;
  });
}
