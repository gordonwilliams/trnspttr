// GET /api/push-key -> { publicKey } (VAPID public key, safe to share).
// 503 until VAPID_PUBLIC_KEY is set in Cloudflare, so the client toggle can
// say "not set up yet" instead of failing obscurely.
export async function onRequestGet(context) {
  const key = context.env.VAPID_PUBLIC_KEY;
  return new Response(
    JSON.stringify(key ? { publicKey: key } : { error: 'Push notifications are not configured yet.' }),
    {
      status: key ? 200 : 503,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    },
  );
}
