import { db } from './supabase';

// Opt-in Web Push ("phone notifications"). Subscribing only ever happens
// from the member tapping the Profile toggle.
export type PushState =
  | 'unsupported'      // no service worker / PushManager (e.g. iOS not installed)
  | 'denied'           // browser permission blocked
  | 'not-configured'   // server VAPID key not set yet
  | 'off'
  | 'on';

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
function bufferToBase64Url(buf: ArrayBuffer | null): string {
  if (!buf) return '';
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function currentPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  } catch {
    return 'unsupported';
  }
}

export async function enablePush(meId: string): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  const keyRes = await fetch('/api/push-key').catch(() => null);
  if (!keyRes?.ok) return 'not-configured';
  const { publicKey } = (await keyRes.json()) as { publicKey?: string };
  if (!publicKey) return 'not-configured';

  const permission = await Notification.requestPermission().catch(() => 'denied' as const);
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey).buffer as ArrayBuffer,
    });
  }
  const { error } = await db().from('push_subscriptions').upsert(
    {
      user_id: meId,
      endpoint: sub.endpoint,
      p256dh: bufferToBase64Url(sub.getKey('p256dh')),
      auth: bufferToBase64Url(sub.getKey('auth')),
    },
    { onConflict: 'endpoint' },
  );
  if (error) throw new Error(error.message);
  const { error: flagErr } = await db()
    .from('profiles')
    .update({ phone_notifications: true })
    .eq('id', meId);
  if (flagErr) throw new Error(flagErr.message);
  return 'on';
}

export async function disablePush(meId: string): Promise<PushState> {
  // Flag off first so the server stops sending even if unsubscribe fails.
  await db().from('profiles').update({ phone_notifications: false }).eq('id', meId);
  if (pushSupported()) {
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await db().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
        await sub.unsubscribe().catch(() => undefined);
      }
    } catch {
      // Flag is already off; subscription will be pruned when it dies.
    }
  }
  return 'off';
}
