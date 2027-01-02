// Cloudflare Pages Function: POST /api/delete-account
// Body: { targetUsername?, reason?, feedback? }
// No targetUsername = self-delete (caller deletes own account).
// targetUsername = admin delete (caller must be admin; cannot delete
// self or another admin this way).
// Deletes storage files, records an anonymised account_deletions row
// (best-effort), then deletes the auth user — profiles and everything
// referencing it cascade. Confirmation + exit-survey email to the
// departing member; notice email to admin(s). No emoticons in emails.
// Secrets: SUPABASE_SERVICE_ROLE_KEY, BREVO_API_KEY, EMAIL_FROM.

const SUPABASE_URL = 'https://nwchirihrxzedskiiitc.supabase.co';
const BUCKET = 'sighting-photos';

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
    return json({ error: 'Account deletion is not configured yet.' }, 503);
  }
  const svc = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };

  const auth = context.request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return json({ error: 'Unauthorised.' }, 401);
  const userRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: serviceKey, authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ error: 'Unauthorised.' }, 401);
  const caller = await userRes.json();

  let targetUsername; let reason; let feedback;
  try {
    ({ targetUsername, reason, feedback } = await context.request.json());
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  reason = typeof reason === 'string' ? reason.slice(0, 200) : null;
  feedback = typeof feedback === 'string' ? feedback.slice(0, 2000) : null;
  const source = targetUsername ? 'admin' : 'self';

  const profileOf = async (filter) => {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/profiles?${filter}&select=*`, { headers: svc });
    const rows = res.ok ? await res.json() : [];
    return rows[0] || null;
  };
  const callerProfile = await profileOf(`id=eq.${caller.id}`);
  if (!callerProfile) return json({ error: 'Unauthorised.' }, 401);

  let target = callerProfile;
  if (source === 'admin') {
    if (!callerProfile.is_admin) return json({ error: 'Admin only.' }, 403);
    target = await profileOf(`username=eq.${encodeURIComponent(targetUsername)}`);
    if (!target && targetUsername.includes('@')) {
      // Orphan auth account (profile already gone): delete by email.
      const listRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
      const listData = listRes.ok ? await listRes.json() : { users: [] };
      const orphan = (listData.users || []).find(
        (u) => (u.email || '').toLowerCase() === targetUsername.toLowerCase(),
      );
      if (orphan) {
        target = {
          id: orphan.id,
          username: targetUsername.split('@')[0],
          display_name: null,
          created_at: orphan.created_at,
          is_admin: false,
          avatar_url: null,
        };
      }
    }
    if (!target) return json({ error: 'Member not found.' }, 404);
    if (target.id === caller.id) return json({ error: 'Use self-delete for your own account.' }, 400);
    if (target.is_admin) return json({ error: 'Admin accounts cannot be deleted this way.' }, 403);
  }

  // Emails + admin recipients, gathered before deletion.
  const usersRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users?per_page=1000`, { headers: svc });
  const usersData = usersRes.ok ? await usersRes.json() : { users: [] };
  const emailById = new Map((usersData.users || []).map((u) => [u.id, u.email]));
  const targetEmail = emailById.get(target.id);
  const adminsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/profiles?is_admin=is.true&select=id`,
    { headers: svc },
  );
  const admins = adminsRes.ok ? await adminsRes.json() : [];
  const adminEmails = (adminEmail
    ? [adminEmail]
    : source === 'admin'
      ? [caller.email]
      : admins.map((a) => emailById.get(a.id))
  ).filter(Boolean);

  // Storage files: sighting media + avatar.
  const sightingsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/sightings?user_id=eq.${target.id}&select=photo_path&limit=1000`,
    { headers: svc },
  );
  const sightingRows = sightingsRes.ok ? await sightingsRes.json() : [];
  const paths = sightingRows.map((r) => r.photo_path).filter(Boolean);
  if (target.avatar_url) paths.push(target.avatar_url);
  let storageRemoved = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE',
      headers: { ...svc, 'content-type': 'application/json' },
      body: JSON.stringify({ prefixes: batch }),
    }).catch(() => null);
    if (res && res.ok) {
      const removed = await res.json().catch(() => []);
      storageRemoved += Array.isArray(removed) ? removed.length : batch.length;
    }
  }

  // Anonymised deletion log (best-effort; works once migration applied).
  await fetch(`${SUPABASE_URL}/rest/v1/account_deletions`, {
    method: 'POST',
    headers: { ...svc, 'content-type': 'application/json', prefer: 'return=minimal' },
    body: JSON.stringify({
      source,
      reason: reason || null,
      feedback: feedback || null,
      member_since: target.created_at || null,
      sightings_count: sightingRows.length,
    }),
  }).catch(() => undefined);

  // Delete the auth user; profile + associated data cascade.
  const delRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${target.id}`, {
    method: 'DELETE',
    headers: svc,
  });
  if (!delRes.ok) {
    return json({ error: `Deletion failed (${delRes.status}). Nothing was deleted; try again or contact Gordon.` }, 502);
  }
  const gone = await profileOf(`id=eq.${target.id}`);
  if (gone) return json({ error: 'Deletion did not complete. Please contact Gordon.' }, 502);

  const sendEmail = (to, subject, text) => fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': brevoKey, 'content-type': 'application/json' },
    body: JSON.stringify({
      sender: { name: 'TRNSPTTR', email: emailFrom },
      replyTo: { name: 'Gordon — TRNSPTTR', email: adminEmail || emailFrom },
      to: to.map((email) => ({ email })),
      subject,
      textContent: text,
    }),
  }).catch(() => undefined);

  const firstName = (target.display_name || target.username || 'there').split(' ')[0];
  const gaveFeedback = Boolean(reason || feedback);
  if (targetEmail) {
    await sendEmail([targetEmail], 'Your TRNSPTTR account has been deleted', [
      `Hi ${firstName},`,
      ``,
      `This confirms your TRNSPTTR account and its associated data — sightings, photos and videos, comments, chat messages, direct messages, likes, notes and game scores — have been permanently deleted.`,
      ``,
      gaveFeedback
        ? `Thanks for telling us why you're leaving. Feedback like yours genuinely helps shape TRNSPTTR, and we'll take it on board.`
        : `If you have a moment, we'd love to know why you decided to leave, and what might bring you back one day. Just reply to this email — a sentence or two is plenty, and it goes straight to Gordon.`,
      ``,
      `Thanks for being part of TRNSPTTR while you were here. You're welcome back any time.`,
      ``,
      `Happy spotting,`,
      `Gordon`,
      `TRNSPTTR admin`,
    ].join('\n'));
  }
  if (adminEmails.length) {
    await sendEmail(adminEmails, `TRNSPTTR account deleted (${source})`, [
      `An account was deleted ${source === 'self' ? 'by the member themselves' : 'by you as admin'}.`,
      ``,
      `Member since: ${target.created_at || 'unknown'}`,
      `Sightings removed: ${sightingRows.length}`,
      `Storage files removed: ${storageRemoved}`,
      reason ? `Reason given: ${reason}` : `Reason given: none`,
      feedback ? `Feedback: ${feedback}` : `Feedback: none`,
      ``,
      `No username or email is kept in the deletion log — stats only.`,
    ].join('\n'));
  }

  return json({ deleted: true, source, storageRemoved });
}
