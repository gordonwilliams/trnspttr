// Cloudflare Pages Function: POST /api/push-send { notificationId }
// Called by the notifications-insert trigger (pg_net) with the shared
// webhook secret. Sends a Web Push to the notification owner's phone(s)
// only if they opted in (profiles.phone_notifications) and have a
// subscription. Dead subscriptions (404/410) are pruned.
// Secrets: MEMBER_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY,
//          VAPID_PUBLIC_KEY (base64url, 65-byte uncompressed point),
//          VAPID_PRIVATE_KEY (base64url, 32-byte scalar), VAPID_SUBJECT optional.

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';
const SITE = 'https://trnspttr.pages.dev';

const b64urlToBytes = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const bytesToB64url = (buf) => {
  let bin = '';
  for (const b of new Uint8Array(buf)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const concat = (...arrs) => {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let off = 0;
  for (const a of arrs) { out.set(a, off); off += a.length; }
  return out;
};

async function hmac(key, data) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}
async function hkdf(salt, ikm, info, length) {
  const prk = await hmac(salt, ikm);
  const out = [];
  let t = new Uint8Array(0);
  for (let i = 1; out.reduce((n, a) => n + a.length, 0) < length; i++) {
    t = await hmac(prk, concat(t, info, new Uint8Array([i])));
    out.push(t);
  }
  return concat(...out).slice(0, length);
}

async function vapidJwt(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const header = bytesToB64url(new TextEncoder().encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = bytesToB64url(new TextEncoder().encode(JSON.stringify({
    aud,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT || 'mailto:trnspttr.pages.dev@gmail.com',
  })));
  const pub = b64urlToBytes(env.VAPID_PUBLIC_KEY);
  const jwk = {
    kty: 'EC', crv: 'P-256',
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
    d: env.VAPID_PRIVATE_KEY,
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${bytesToB64url(sig)}`;
}

// RFC 8291 aes128gcm payload encryption.
async function encryptPayload(sub, plaintext) {
  const clientPub = b64urlToBytes(sub.p256dh);
  const authSecret = b64urlToBytes(sub.auth);
  const serverKeys = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'],
  );
  const serverPub = new Uint8Array(await crypto.subtle.exportKey('raw', serverKeys.publicKey));
  const clientKey = await crypto.subtle.importKey(
    'raw', clientPub, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const shared = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: clientKey }, serverKeys.privateKey, 256,
  ));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyInfo = concat(new TextEncoder().encode('WebPush: info\0'), clientPub, serverPub);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);
  const cek = await hkdf(salt, ikm, new TextEncoder().encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, new TextEncoder().encode('Content-Encoding: nonce\0'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const padded = concat(new TextEncoder().encode(plaintext), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, aesKey, padded,
  ));
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([serverPub.length]), serverPub, ciphertext);
}

export async function onRequestPost(context) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  const env = context.env;
  if (!env.MEMBER_WEBHOOK_SECRET || !env.SUPABASE_SERVICE_ROLE_KEY ||
      !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return json({ error: 'Push notifications are not configured yet.' }, 503);
  }
  if (context.request.headers.get('x-webhook-secret') !== env.MEMBER_WEBHOOK_SECRET) {
    return json({ error: 'Unauthorised.' }, 401);
  }
  let notificationId;
  try {
    ({ notificationId } = await context.request.json());
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  if (!notificationId) return json({ error: 'notificationId required.' }, 400);

  const svc = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
  const nRes = await fetch(
    `${SUPABASE_URL}/rest/v1/notifications?id=eq.${notificationId}&select=*`,
    { headers: svc },
  );
  const [n] = nRes.ok ? await nRes.json() : [];
  if (!n) return json({ sent: 0, note: 'Notification not found.' });

  const pRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${n.user_id}&select=phone_notifications`,
    { headers: svc },
  );
  const [profile] = pRes.ok ? await pRes.json() : [];
  if (!profile?.phone_notifications) return json({ sent: 0, note: 'Member has not opted in.' });

  const sRes = await fetch(
    `${SUPABASE_URL}/rest/v1/push_subscriptions?user_id=eq.${n.user_id}&select=*`,
    { headers: svc },
  );
  const subs = sRes.ok ? await sRes.json() : [];
  if (!subs.length) return json({ sent: 0, note: 'No subscriptions.' });

  const url = n.sighting_id ? `${SITE}/s/${n.sighting_id}` : `${SITE}/`;
  const payload = JSON.stringify({ title: 'TRNSPTTR', body: n.body, url, kind: n.kind, channel: n.channel ?? null });

  let sent = 0;
  let pruned = 0;
  for (const sub of subs) {
    try {
      const body = await encryptPayload(sub, payload);
      const jwt = await vapidJwt(sub.endpoint, env);
      const res = await fetch(sub.endpoint, {
        method: 'POST',
        headers: {
          authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: '86400',
          urgency: 'normal',
        },
        body,
      });
      if (res.status === 404 || res.status === 410) {
        await fetch(`${SUPABASE_URL}/rest/v1/push_subscriptions?id=eq.${sub.id}`, {
          method: 'DELETE', headers: svc,
        }).catch(() => undefined);
        pruned++;
      } else if (res.ok || res.status === 201) {
        sent++;
      }
    } catch {
      // One bad subscription must not block the rest.
    }
  }
  return json({ sent, pruned });
}
