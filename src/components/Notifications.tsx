import { useCallback, useEffect, useState } from 'react';
import { db } from '../lib/supabase';
import { formatDateTime } from '../lib/types';
import FreightIcon from './FreightIcon';

export interface AppNotification {
  id: string;
  kind: 'message' | 'like' | 'freight' | 'comment' | 'comment_like' | 'tag';
  channel?: string | null;
  sighting_id: string | null;
  body: string;
  is_read: boolean;
  created_at: string;
}

interface Props {
  meId: string;
  onOpenSighting: (id: string) => void;
  onOpenMessages: () => void;
}

export default function Notifications({ meId, onOpenSighting, onOpenMessages }: Props) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data } = await db()
      .from('notifications')
      .select('*')
      .eq('user_id', meId)
      .order('created_at', { ascending: false })
      .limit(50);
    setItems((data ?? []) as AppNotification[]);
  }, [meId]);

  useEffect(() => {
    void load();
    const channel = db()
      .channel(`notifications-${meId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${meId}` },
        (payload) => {
          const n = payload.new as AppNotification;
          setItems((prev) => [n, ...prev].slice(0, 50));
          // Mobile/browser notification when permission has been granted.
          if ('Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('TRNSPTTR', { body: n.body, icon: '/icon-192.png' });
            } catch {
              // Some mobile browsers require service-worker notifications.
              void navigator.serviceWorker?.ready.then((reg) =>
                reg.showNotification('TRNSPTTR', { body: n.body, icon: '/icon-192.png' }),
              ).catch(() => undefined);
            }
          }
        },
      )
      .subscribe();
    return () => { void db().removeChannel(channel); };
  }, [load, meId]);

  const unread = items.filter((i) => !i.is_read).length;

  async function toggleOpen() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      setItems((prev) => prev.map((i) => ({ ...i, is_read: true })));
      await db().from('notifications').update({ is_read: true }).eq('user_id', meId).eq('is_read', false);
    }
  }

  async function enableBrowserNotifications() {
    if (!('Notification' in window)) return;
    await Notification.requestPermission().catch(() => undefined);
  }

  function openItem(n: AppNotification) {
    setOpen(false);
    if ((n.kind === 'like' || n.kind === 'freight' || n.kind === 'comment' || n.kind === 'comment_like' || n.kind === 'tag') && n.sighting_id) onOpenSighting(n.sighting_id);
    else onOpenMessages();
  }

  return (
    <div className="notif-wrap">
      <button
        type="button"
        className="notif-bell"
        onClick={() => void toggleOpen()}
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
      >
        🔔
        {unread > 0 && <span className="notif-badge">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="notif-panel" role="menu" aria-label="Notifications">
          <div className="row-between">
            <strong>Notifications</strong>
            {'Notification' in window && Notification.permission === 'default' && (
              <button type="button" className="btn btn-small" onClick={() => void enableBrowserNotifications()}>
                Enable phone alerts
              </button>
            )}
          </div>
          {items.length === 0 && <p className="muted small">No notifications yet. Likes and messages will show up here.</p>}
          {items.map((n) => (
            <button key={n.id} type="button" className="notif-item" onClick={() => openItem(n)}>
              <span>{n.kind === 'like' || n.kind === 'comment_like' ? '❤️' : n.kind === 'tag' ? '🏷️' : n.kind === 'comment' ? '💬' : n.kind === 'freight' ? <FreightIcon size={30} /> : '✉️'} {n.body.replace(/^🚛 /, '')}</span>
              <span className="muted small">{formatDateTime(n.created_at)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
