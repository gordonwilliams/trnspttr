// Cloudflare Pages Function: GET /api/youtube-check?id=<11-char video id>
// Validates a YouTube video before TRNSPTTR stores it as Barrie's featured
// video. YouTube oEmbed has no CORS headers, so the browser cannot call it
// directly; this proxy checks server-side. oEmbed returns 200 + title for a
// real, embeddable video, 401 when embedding is disabled, 404 when the
// video does not exist / is private / removed.
// Returns { ok: true, title, author } or { ok: false, reason }.

export async function onRequestGet({ request }) {
  const id = new URL(request.url).searchParams.get('id') || '';
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return Response.json({ ok: false, reason: 'invalid-id' }, { status: 400 });
  }
  try {
    const target = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${id}`,
    )}&format=json`;
    const res = await fetch(target, { headers: { 'User-Agent': 'TRNSPTTR/1.0' } });
    if (res.status === 401 || res.status === 403) {
      return Response.json({ ok: false, reason: 'not-embeddable' });
    }
    if (!res.ok) {
      return Response.json({ ok: false, reason: 'not-found' });
    }
    const data = await res.json();
    if (!data || typeof data.title !== 'string' || !data.title) {
      return Response.json({ ok: false, reason: 'not-found' });
    }
    return Response.json({
      ok: true,
      title: data.title,
      author: typeof data.author_name === 'string' ? data.author_name : '',
    });
  } catch {
    return Response.json({ ok: false, reason: 'check-failed' }, { status: 502 });
  }
}
