// Cloudflare Pages Function: POST /api/notify-member { profileId }
// Called by a Supabase database trigger when a new member joins.
// Emails every admin the new member's details via Brevo.
// Secrets: MEMBER_WEBHOOK_SECRET, SUPABASE_SERVICE_ROLE_KEY,
//          BREVO_API_KEY, EMAIL_FROM (Cloudflare environment variables).

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';
const SITE = 'https://trnspttr.pages.dev';

export async function onRequestPost(context) {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });

  const secret = context.env.MEMBER_WEBHOOK_SECRET;
  const serviceKey = context.env.SUPABASE_SERVICE_ROLE_KEY;
  const brevoKey = context.env.BREVO_API_KEY;
  const emailFrom = context.env.EMAIL_FROM;
  if (!secret || !serviceKey || !brevoKey || !emailFrom) {
    return json({ error: 'Member notifications are not configured yet.' }, 503);
  }
  if (context.request.headers.get('x-webhook-secret') !== secret) {
    return json({ error: 'Unauthorised.' }, 401);
  }

  let profileId;
  let username;
  try {
    ({ profileId, username } = await context.request.json());
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  if (!profileId && !username) return json({ error: 'profileId required.' }, 400);

  // Send the key on both headers: PostgREST takes the role from
  // Authorization, and Supabase's gateway translates a matching
  // sb_secret_ key there into the service_role role. apikey alone
  // runs as anon and RLS returns no rows.
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };

  // Claim this member for admin notification (only once). Read first, then
  // mark notified best-effort: a failed claim PATCH must not silently drop
  // the admin email (that is exactly what happened for mattdrives).
  const memberFilter = profileId
    ? `id=eq.${profileId}`
    : `username=eq.${encodeURIComponent(username)}`;
  const memberRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?${memberFilter}&select=*`,
    { headers: { ...svc, 'cache-control': 'no-cache' }, cache: 'no-store' },
  );
  const members = memberRes.ok ? await memberRes.json() : [];
  if (!members.length) {
    const detail = memberRes.ok ? '' : (await memberRes.text().catch(() => '')).slice(0, 200);
    const keyKind = serviceKey.startsWith('sb_secret_')
      ? 'sb_secret'
      : serviceKey.startsWith('sb_publishable_')
        ? 'sb_publishable'
        : serviceKey.startsWith('eyJ')
          ? 'legacy-jwt'
          : 'other';
    let roleInfo = '';
    try {
      const whoRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/whoami_role`, {
        method: 'POST',
        headers: { ...svc, 'content-type': 'application/json' },
        body: '{}',
      });
      roleInfo = ` whoami=${whoRes.status} ${(await whoRes.text()).slice(0, 160)}`;
      const dbgRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/debug_profiles`, {
        method: 'POST',
        headers: { ...svc, 'content-type': 'application/json' },
        body: '{}',
      });
      roleInfo += ` debug=${dbgRes.status} ${(await dbgRes.text()).slice(0, 300)} profileId=${profileId}`;
    } catch (e) {
      roleInfo = ` whoami-error=${String(e).slice(0, 80)}`;
    }
    return json({
      sent: 0,
      note: `Member lookup failed (${memberRes.status}, key=${keyKind}, len=${serviceKey.length}). ${detail}${roleInfo}`,
    });
  }
  const member = members[0];
  if (member.admin_notified_at) return json({ sent: 0, note: 'Already notified.' });
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${member.id}`, {
    method: 'PATCH',
    headers: { ...svc, 'content-type': 'application/json' },
    body: JSON.stringify({ admin_notified_at: new Date().toISOString() }),
  }).catch(() => undefined);

  // Admins + email addresses
  const adminsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?is_admin=is.true&select=id,display_name,username`,
    { headers: svc },
  );
  const admins = adminsRes.ok ? await adminsRes.json() : [];
  const usersRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
  const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
  const emailById = new Map((usersData.users || []).map((u) => [u.id, u.email]));
  const recipients = admins
    .map((a) => ({ email: emailById.get(a.id), name: a.display_name || a.username }))
    .filter((r) => r.email);
  if (!recipients.length) return json({ sent: 0 });

  // Automatic welcome DM from the first admin.
  const welcomeAdmin = admins[0];
  if (welcomeAdmin && welcomeAdmin.id !== member.id) {
    const firstName = (member.display_name || member.username).split(' ')[0];
    const welcome = [
      `Welcome to TRNSPTTR, ${firstName}! 🚂 Great to have you aboard.`,
      ``,
      `A few quick tips to get started:`,
      `- Post your first sighting: tap 📷 Take photo on the Upload tab to snap a train in-app — the pin drops on your GPS spot automatically. Geotagged older photos pin where they were taken, too. (On Android, open TRNSPTTR in Chrome for uploads.)`,
      `- Check the Live tab to see the 10 closest trains to you right now — live across Victoria, NSW, Queensland, South Australia and the ACT, estimated from the timetable in WA — with destinations and direction of travel, plus scheduled heritage trains within 50 km of you.`,
      `- The 🔔 bell up top alerts you when someone messages you or likes your sighting — tap it to enable phone alerts.`,
      `- The 🚂 Heritage tab has timetables and tour dates for 24 heritage railways and operators Australia-wide (Puffing Billy, Thirlmere, Kuranda, Steamrail tours and more), and the 📰 News tab has the Christmas challenge, app updates and freight info.`,
      `- The 📝 Notes tab is your private spot for free-form notes — loco numbers, planned trips, anything. Only you can see yours.`,
      `- In your Profile you can add a profile picture, turn on "Email me about new sightings" and Freight alerts, and allow direct messages if you'd like other spotters to message you.`,
      `- You can also install TRNSPTTR like an app from your browser menu.`,
      ``,
      `It's brand new and invite-only, so if anything looks odd, message me here and I'll get it fixed. Happy spotting! 📸`,
      ``,
      `— ${welcomeAdmin.display_name || welcomeAdmin.username}`,
    ].join('\n');
    await fetch(`${SUPABASE_URL}/rest/v1/direct_messages`, {
      method: 'POST',
      headers: { ...svc, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender_id: welcomeAdmin.id,
        recipient_id: member.id,
        body: welcome.slice(0, 2000),
      }),
    }).catch(() => undefined);
  }

  const memberEmail = emailById.get(member.id) || 'unknown';
  const joined = new Date(member.created_at).toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const displayName = member.display_name || member.username;
  const subject = `👋 New TRNSPTTR member: ${displayName} (@${member.username})`;
  const textContent = [
    `G'day admin,`,
    ``,
    `A new member just joined TRNSPTTR:`,
    ``,
    `Display name: ${displayName}`,
    `Username: @${member.username}`,
    `Email: ${memberEmail}`,
    `Joined: ${joined}`,
    ``,
    `Say hello in the chat or send them a direct message (as admin you can message any member): ${SITE}`,
  ].join('\n');
  const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const htmlContent =
    `<p>G'day admin,</p><p>A new member just joined TRNSPTTR:</p>` +
    `<p><strong>${esc(displayName)}</strong> (@${esc(member.username)})` +
    `<br>Email: ${esc(memberEmail)}<br>Joined: ${esc(joined)}</p>` +
    `<p>Say hello in the chat or send them a direct message (as admin you can message any member): ` +
    `<a href="${SITE}">${SITE}</a></p>`;

  const sendRes = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'TRNSPTTR', email: emailFrom },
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
