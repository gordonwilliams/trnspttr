// Cloudflare Pages Function: POST /api/notify-sighting { sightingId }
// Called by the app right after a member uploads a sighting. Emails every
// member who opted in to email notifications (except the uploader) via Brevo.
// Secrets (Cloudflare environment variables, never in the repo):
//   SUPABASE_SERVICE_ROLE_KEY, BREVO_API_KEY, EMAIL_FROM (verified sender)

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';
const SITE = 'https://trnspttr.pages.dev';

export async function onRequestPost(context) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });

  const serviceKey = context.env.SUPABASE_SERVICE_ROLE_KEY;
  const brevoKey = context.env.BREVO_API_KEY;
  const emailFrom = context.env.EMAIL_FROM;
  const adminEmail = context.env.ADMIN_EMAIL;
  if (!serviceKey || !brevoKey || !emailFrom) {
    return json({ error: 'Email notifications are not configured yet.' }, 503);
  }

  const auth = context.request.headers.get('authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Not signed in.' }, 401);

  let sightingId;
  try {
    ({ sightingId } = await context.request.json());
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  if (!sightingId) return json({ error: 'sightingId required.' }, 400);

  // Send the key on both headers: PostgREST takes the role from
  // Authorization, and Supabase's gateway translates a matching
  // sb_secret_ key there into the service_role role. apikey alone
  // runs as anon and RLS returns no rows.
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };

  // Who is calling?
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ error: 'Not signed in.' }, 401);
  const user = await userRes.json();

  // Claim the sighting for notification (only its owner, only once).
  const claimRes = await fetch(
    `${SUPABASE_URL}/rest/v1/sightings?id=eq.${sightingId}&user_id=eq.${user.id}&notified_at=is.null`,
    {
      method: 'PATCH',
      headers: { ...svc, 'content-type': 'application/json', prefer: 'return=representation' },
      body: JSON.stringify({ notified_at: new Date().toISOString() }),
    },
  );
  const claimed = claimRes.ok ? await claimRes.json() : [];
  if (!claimed.length) return json({ sent: 0, note: 'Already notified or not your sighting.' });
  const s = claimed[0];

  // Uploader name
  const profRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${s.user_id}&select=display_name,username`,
    { headers: svc },
  );
  const [uploader] = profRes.ok ? await profRes.json() : [];
  const uploaderName = uploader?.display_name || uploader?.username || 'A fellow spotter';

  // Opted-in members (excluding uploader)
  const optRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?email_notifications=is.true&id=neq.${s.user_id}&select=id,display_name,username`,
    { headers: svc },
  );
  const optedIn = optRes.ok ? await optRes.json() : [];
  if (!optedIn.length) return json({ sent: 0 });

  // Their email addresses (auth admin API, service role only)
  const usersRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
  const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
  const emailById = new Map((usersData.users || []).map((u) => [u.id, u.email]));
  const recipients = optedIn
    .map((p) => ({ email: emailById.get(p.id), name: p.display_name || p.username }))
    .filter((r) => r.email);
  if (!recipients.length) return json({ sent: 0 });

  const spotted = new Date(s.spotted_at).toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const link = `${SITE}/s/${s.id}`;
  const subject = `🚂 New sighting on TRNSPTTR: ${s.title}`;
  const lines = [
    `G'day spotter,`,
    ``,
    `${uploaderName} just uploaded a new sighting on TRNSPTTR:`,
    ``,
    `Title: ${s.title}`,
    s.loco ? `Loco/class: ${s.loco}` : null,
    s.location_name ? `Location: ${s.location_name}` : null,
    `Spotted: ${spotted}`,
    s.description ? `\n${s.description}` : null,
    ``,
    `See it on the map: ${link}`,
    ``,
    `You're receiving this because you turned on email notifications in TRNSPTTR.`,
    `To stop these emails, open TRNSPTTR, go to Profile, and untick "Email me about new sightings".`,
  ].filter((l) => l !== null);
  const textContent = lines.join('\n');
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const htmlContent =
    `<p>G'day spotter,</p><p><strong>${esc(uploaderName)}</strong> just uploaded a new sighting on TRNSPTTR:</p>` +
    `<p><strong>${esc(s.title)}</strong>` +
    (s.loco ? `<br>Loco/class: ${esc(s.loco)}` : '') +
    (s.location_name ? `<br>Location: ${esc(s.location_name)}` : '') +
    `<br>Spotted: ${esc(spotted)}</p>` +
    (s.description ? `<p>${esc(s.description)}</p>` : '') +
    `<p><a href="${link}">See it on the map</a></p>` +
    `<p style="color:#666;font-size:13px">You're receiving this because you turned on email notifications in TRNSPTTR. ` +
    `To stop these emails, open TRNSPTTR, go to Profile, and untick “Email me about new sightings”.</p>`;

  const sendRes = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'TRNSPTTR', email: emailFrom },
      replyTo: { name: 'Gordon — TRNSPTTR', email: adminEmail || emailFrom },
      subject,
      textContent,
      htmlContent,
      messageVersions: recipients.map((r) => ({ to: [{ email: r.email, name: r.name }] })),
    }),
  });
  if (!sendRes.ok) {
    const detail = await sendRes.text().catch(() => '');
    return json({ error: 'Email provider rejected the send.', detail: detail.slice(0, 200) }, 502);
  }
  return json({ sent: recipients.length });
}
