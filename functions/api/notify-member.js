// Cloudflare Pages Function: POST /api/notify-member { profileId, event? }
// Called by Supabase database triggers: on profile insert (new member —
// invite-approved joins get the welcome DM; open sign-ups are 'pending'
// and admins get an approval-needed email instead) and on approval
// (event 'approved' — welcome DM + approval email to the member).
// Emails via Brevo.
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
  const adminEmail = context.env.ADMIN_EMAIL; // optional: admin inbox override
  if (!secret || !serviceKey || !brevoKey || !emailFrom) {
    return json({ error: 'Member notifications are not configured yet.' }, 503);
  }
  if (context.request.headers.get('x-webhook-secret') !== secret) {
    return json({ error: 'Unauthorised.' }, 401);
  }

  let profileId;
  let username;
  let event;
  try {
    ({ profileId, username, event } = await context.request.json());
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
    return json({
      sent: 0,
      note: `Member lookup failed (${memberRes.status}, key=${keyKind}, len=${serviceKey.length}). ${detail}`,
    });
  }
  const member = members[0];
  // Pre-migration profiles have no approval_status: treat as approved so
  // invite joins keep the old behaviour until the migration lands.
  const status = member.approval_status || 'approved';
  const isApprovalEvent = event === 'approved';

  // Admins + email addresses
  const adminsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?is_admin=is.true&select=id,display_name,username`,
    { headers: svc },
  );
  const admins = adminsRes.ok ? await adminsRes.json() : [];
  const usersRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
  const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
  const emailById = new Map((usersData.users || []).map((u) => [u.id, u.email]));
  const recipients = adminEmail
    ? [{ email: adminEmail, name: 'TRNSPTTR admin' }]
    : admins
        .map((a) => ({ email: emailById.get(a.id), name: a.display_name || a.username }))
        .filter((r) => r.email);
  const memberEmail = emailById.get(member.id) || 'unknown';
  const displayName = member.display_name || member.username;
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');

  async function sendEmail(to, subject, textContent, htmlContent) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
      body: JSON.stringify({
        sender: { name: 'TRNSPTTR', email: emailFrom },
        replyTo: { name: 'Gordon — TRNSPTTR', email: adminEmail || emailFrom },
        subject,
        textContent,
        htmlContent,
        messageVersions: to.map((r) => ({ to: [{ email: r.email, name: r.name }] })),
      }),
    });
    return res;
  }

  // Automatic welcome DM from the first admin, claimed once via
  // welcome_sent_at so approval + join triggers cannot double-send.
  async function sendWelcome() {
    const welcomeAdmin = admins[0];
    if (!welcomeAdmin || welcomeAdmin.id === member.id) return;
    if (member.welcome_sent_at) return;
    const claim = await fetch(
      `${SUPABASE_URL}/rest/v1/profiles?id=eq.${member.id}&welcome_sent_at=is.null`,
      {
        method: 'PATCH',
        headers: { ...svc, 'content-type': 'application/json', prefer: 'return=representation' },
        body: JSON.stringify({ welcome_sent_at: new Date().toISOString() }),
      },
    ).catch(() => null);
    if (claim && claim.ok) {
      const claimed = await claim.json().catch(() => []);
      if (!claimed.length) return; // another call already sent it
    }
    // If the claim PATCH failed (e.g. column not migrated yet), fall
    // through and send — a duplicate beats no welcome at all.
    const firstName = (member.display_name || member.username).split(' ')[0];
    const welcome = [
      `Welcome to TRNSPTTR, ${firstName}! 🚂 Great to have you aboard.`,
      ``,
      `A few quick tips to get started:`,
      `- Post your first sighting: tap 📷 Take photo on the Upload tab to snap a train in-app — the pin drops on your GPS spot automatically. Geotagged older photos pin where they were taken, too. (On Android, open TRNSPTTR in Chrome for uploads.)`,
      `- Check the Live tab to see the 20 closest trains to you right now — or tap Choose lines and tick your favourite states, services and lines — live across VIC, NSW, QLD, SA and the ACT (timetable-estimated in WA), with coloured route lines, destinations, direction, and heritage trains within 50 km.`,
      `- The 🔔 bell up top alerts you when someone messages you, comments on or likes your sighting, or likes your comment. A yellow glow on a sighting's 💬 count means a comment you haven't read yet, and Sightings → My posts shows just your own catches.`,
      `- The 🚂 Heritage tab has timetables and tour dates for heritage railways Australia-wide (Puffing Billy, Thirlmere, Kuranda and more), the 📰 News tab has app updates and freight info, and the 🎮 Games tab has Coupling Up (adventure game, autosaves) and the Puffing Billy Driver Simulator, both with member leaderboards.`,
      `- The 💬 Chat tab has channels for General, Announcements, your state, Heritage, Freight and more — say g'day in your state channel.`,
      `- The 📝 Notes tab is your private spot for notes — loco numbers, planned trips, anything. Only you can see yours.`,
      `- In your Profile you can add a profile picture and switch on the opt-ins: Phone notifications (buzz for messages, comments, likes and tags), "Notify me when I'm tagged", "Email me about new sightings", Freight alerts, and direct messages so other spotters can message you. All off by default — turn on what suits you.`,
      `- You can also install TRNSPTTR like an app from your browser menu.`,
      ``,
      `It's brand new and growing, so if anything looks odd, message me here and I'll get it fixed. Happy spotting! 📸`,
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

  if (isApprovalEvent) {
    if (status !== 'approved') return json({ sent: 0, note: 'Not approved.' });
    await sendWelcome();
    if (memberEmail !== 'unknown') {
      await sendEmail(
        [{ email: memberEmail, name: displayName }],
        '✅ You are approved — welcome to TRNSPTTR!',
        [
          `G'day ${displayName},`,
          ``,
          `Good news: Gordon has approved your TRNSPTTR account. Posting, chat,`,
          `messages and game scores are all unlocked.`,
          ``,
          `Jump in: ${SITE}`,
          ``,
          `One quick tip before you start: pop into your Profile tab and switch`,
          `on the opt-ins that suit you — they're all off by default, so nothing`,
          `buzzes or emails you unless you ask it to:`,
          ``,
          `- Phone notifications: your phone buzzes for direct messages, comments,`,
          `  likes and tags, so you never miss someone heading your way.`,
          `- Notify me when I'm tagged: members can tag you in chat and comments`,
          `  with @yourusername — turn this on to hear about it (your tag shows blue).`,
          `- Allow direct messages: lets other spotters message you privately,`,
          `  handy for a heads-up about something coming down the line.`,
          `- Email me about new sightings: a short email when a member posts.`,
          `- Freight alerts: notified the moment a freight sighting is posted,`,
          `  while there's still time to intercept it.`,
          ``,
          `Spot it. Snap it. Share it. 🚂`,
          ``,
          `— Gordon, TRNSPTTR admin`,
        ].join('\n'),
        `<p>G'day ${esc(displayName)},</p>` +
          `<p>Good news: Gordon has approved your TRNSPTTR account. Posting, chat, messages and game scores are all unlocked.</p>` +
          `<p>Jump in: <a href="${SITE}">${SITE}</a></p>` +
          `<p>One quick tip before you start: pop into your Profile tab and switch on the opt-ins that suit you — they're all off by default, so nothing buzzes or emails you unless you ask it to:</p>` +
          `<ul>` +
          `<li><strong>Phone notifications</strong> — your phone buzzes for direct messages, comments, likes and tags.</li>` +
          `<li><strong>Notify me when I'm tagged</strong> — members can tag you in chat and comments with @yourusername; turn this on to hear about it (your tag shows blue).</li>` +
          `<li><strong>Allow direct messages</strong> — other spotters can message you privately with a heads-up.</li>` +
          `<li><strong>Email me about new sightings</strong> — a short email when a member posts.</li>` +
          `<li><strong>Freight alerts</strong> — notified the moment a freight sighting is posted, while there's still time to intercept it.</li>` +
          `</ul>` +
          `<p>Spot it. Snap it. Share it. 🚂</p><p>— Gordon, TRNSPTTR admin</p>`,
      ).catch(() => undefined);
    }
    return json({ sent: 1, note: 'Approval welcome sent.' });
  }

  // New-profile event. Claim admin notification once; a failed claim PATCH
  // must not silently drop the admin email.
  if (member.admin_notified_at) return json({ sent: 0, note: 'Already notified.' });
  await fetch(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${member.id}`, {
    method: 'PATCH',
    headers: { ...svc, 'content-type': 'application/json' },
    body: JSON.stringify({ admin_notified_at: new Date().toISOString() }),
  }).catch(() => undefined);

  // Honeypot-rejected bots: no admin email, no welcome.
  if (status === 'rejected') return json({ sent: 0, note: 'Rejected sign-up, not notified.' });

  if (status === 'approved') await sendWelcome();
  if (!recipients.length) return json({ sent: 0 });

  const joined = new Date(member.created_at).toLocaleString('en-AU', {
    timeZone: 'Australia/Sydney',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const pending = status === 'pending';
  const application = [
    member.home_city || member.home_state
      ? `From: ${[member.home_city, member.home_state].filter(Boolean).join(', ')}`
      : null,
    member.heard_about ? `Heard via: ${member.heard_about}` : null,
    member.spot_interests ? `Spots: ${member.spot_interests}` : null,
    member.about ? `About: ${member.about}` : null,
    member.rules_agreed_at ? 'Rules agreed: yes' : null,
  ].filter(Boolean);
  const subject = pending
    ? `⏳ TRNSPTTR approval needed: ${displayName} (@${member.username})`
    : `👋 New TRNSPTTR member: ${displayName} (@${member.username})`;
  const textContent = [
    `G'day admin,`,
    ``,
    pending
      ? `Someone joined TRNSPTTR without an invite code and is waiting for approval:`
      : `A new member just joined TRNSPTTR:`,
    ``,
    `Display name: ${displayName}`,
    `Username: @${member.username}`,
    `Email: ${memberEmail}`,
    `Joined: ${joined}`,
    ...application,
    ``,
    pending
      ? `Approve or reject them in Profile -> Admin -> Member approvals: ${SITE}`
      : `Say hello in the chat or send them a direct message (as admin you can message any member): ${SITE}`,
  ].join('\n');
  const htmlContent =
    `<p>G'day admin,</p><p>${pending
      ? 'Someone joined TRNSPTTR without an invite code and is <strong>waiting for approval</strong>:'
      : 'A new member just joined TRNSPTTR:'}</p>` +
    `<p><strong>${esc(displayName)}</strong> (@${esc(member.username)})` +
    `<br>Email: ${esc(memberEmail)}<br>Joined: ${esc(joined)}` +
    application.map((line) => `<br>${esc(line)}`).join('') +
    `</p>` +
    `<p>${pending
      ? `Approve or reject them in Profile → Admin → Member approvals: <a href="${SITE}">${SITE}</a>`
      : `Say hello in the chat or send them a direct message (as admin you can message any member): <a href="${SITE}">${SITE}</a>`}</p>`;

  const sendRes = await sendEmail(recipients, subject, textContent, htmlContent);
  if (!sendRes.ok) {
    const detail = await sendRes.text().catch(() => '');
    return json({ error: 'Email provider rejected the send.', detail: detail.slice(0, 200) }, 502);
  }
  return json({ sent: recipients.length });
}
