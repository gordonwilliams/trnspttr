// Cloudflare Pages Function: POST /api/member-email
// Admin-only member update email. Body: { subject, text, html, dryRun? }
// Caller must send their Supabase access token as Bearer; we verify the
// user and that their profile is_admin before sending anything.
// Recipients: approved members only, one Brevo messageVersion each so
// addresses are never exposed to each other. Reply-To is the sender
// address (EMAIL_FROM) so member feedback lands in the admin inbox.
// Secrets: SUPABASE_SERVICE_ROLE_KEY, BREVO_API_KEY, EMAIL_FROM.

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';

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
    return json({ error: 'Member email is not configured yet.' }, 503);
  }
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };

  const auth = context.request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return json({ error: 'Unauthorised.' }, 401);
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ error: 'Unauthorised.' }, 401);
  const user = await userRes.json();
  const profRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?id=eq.${user.id}&select=is_admin,username`,
    { headers: svc },
  );
  const profs = profRes.ok ? await profRes.json() : [];
  if (!profs.length || !profs[0].is_admin) return json({ error: 'Admin only.' }, 403);

  let subject; let text; let html; let dryRun;
  try {
    ({ subject, text, html, dryRun } = await context.request.json());
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  if (!subject || !text) return json({ error: 'subject and text required.' }, 400);

  const membersRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?approval_status=eq.approved&select=id,display_name,username&limit=1000`,
    { headers: svc },
  );
  const members = membersRes.ok ? await membersRes.json() : [];
  const usersRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
  const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
  const emailById = new Map((usersData.users || []).map((u) => [u.id, u.email]));
  const recipients = members
    .map((m) => ({ email: emailById.get(m.id), name: m.display_name || m.username }))
    .filter((r) => r.email);

  if (dryRun) return json({ dryRun: true, recipients: recipients.length, from: emailFrom });

  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const htmlContent = html || `<div style="font-family:sans-serif;line-height:1.5">${esc(text).replace(/\n/g, '<br>')}</div>`;
  let sent = 0;
  const failures = [];
  // Brevo messageVersions cap: batch 50 at a time.
  for (let i = 0; i < recipients.length; i += 50) {
    const batch = recipients.slice(i, i + 50);
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'TRNSPTTR', email: emailFrom },
        replyTo: { name: 'Gordon — TRNSPTTR', email: adminEmail || emailFrom },
        subject,
        textContent: text,
        htmlContent,
        messageVersions: batch.map((r) => ({ to: [{ email: r.email, name: r.name }] })),
      }),
    });
    if (res.ok) sent += batch.length;
    else failures.push({ batch: i / 50, status: res.status, detail: (await res.text().catch(() => '')).slice(0, 200) });
  }
  // Confirmation copy to the admin who sent it.
  if (sent > 0 && (adminEmail || user.email)) {
    await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'TRNSPTTR', email: emailFrom },
        to: [{ email: adminEmail || user.email }],
        subject: `Confirmation: member email sent to ${sent} members — ${subject}`,
        textContent: [
          `Your TRNSPTTR member email was sent to ${sent} of ${recipients.length} approved members.`,
          failures.length ? `Failures: ${JSON.stringify(failures)}` : `No failures.`,
          ``,
          `Subject: ${subject}`,
          ``,
          `--- Message as sent ---`,
          ``,
          text,
        ].join('\n'),
      }),
    }).catch(() => undefined);
  }
  return json({ sent, recipients: recipients.length, failures });
}
