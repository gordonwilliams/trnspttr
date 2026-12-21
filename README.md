# TRNSPTTR (Train Spotter) — public web app

An invite-only train-spotting community: members log in, upload train photos
with descriptions, see sightings as pins on an OpenStreetMap, tap a pin for
details and comments, and chat in a shared room.

**Stack:** Vite + React + TypeScript, hosted on **Cloudflare Pages**;
**Supabase** for Auth, Postgres, photo Storage and Realtime chat;
**Leaflet + OpenStreetMap** for maps. Designed to run on free tiers.

## Gordon's actual project values

| Thing | Value |
|---|---|
| GitHub username | `gordonwilliams` |
| GitHub repository to create | `trnspttr` → https://github.com/gordonwilliams/trnspttr |
| Supabase project | `trnspttr` |
| `VITE_SUPABASE_URL` | `https://nwchirihrxzedskiiitc.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | `<publishable key from Supabase Project Settings → API>` |

These are the **publishable/anon** values, safe in browser code with Row
Level Security. They are already in the local `.env.local` (gitignored,
never committed) for local testing, and the same two variables must be
entered in Cloudflare Pages (step 4). `.env.example` keeps placeholders.

> **Security rule:** the browser only ever uses the Supabase **anon /
> publishable key**, protected by Row Level Security. Never put the
> **service-role key** or the **database password** in this codebase, in
> Cloudflare environment variables for the client, or in chat.

---

## 1. Set up Supabase (database, logins, photos, chat)

You already created a Supabase project named `trnspttr` (Sydney region if it
was offered — the region cannot be changed later).

1. Open the [Supabase dashboard](https://supabase.com/dashboard) and select
   the `trnspttr` project.
2. Go to **SQL Editor → New query**, paste the entire contents of
   [`supabase/migrations/20261221000000_init.sql`](supabase/migrations/20261221000000_init.sql),
   and click **Run**. This creates:
   - tables: `profiles`, `invite_codes`, `sightings`, `comments`,
     `chat_messages`, `reports`
   - Row Level Security policies (members read; write only your own rows;
     admins can delete anything and manage invites/reports)
   - the private **`sighting-photos`** storage bucket and its policies
     (if the bucket insert fails for any reason, create it manually:
     **Storage → New bucket**, name `sighting-photos`, **Public bucket OFF**,
     then re-run just the storage policy section of the SQL)
   - the invite-code sign-up gate (a database trigger — sign-ups without a
     valid code are rejected server-side)
   - Realtime for chat/comments/sightings
3. Create your first invite code in the SQL Editor (pick your own code —
   do not use this example as-is):

   ```sql
   insert into public.invite_codes (code, note, max_uses)
   values ('CHANGE-ME-FIRST-CODE', 'Gordon bootstrap', 1);
   ```

4. Get your connection values: **Project Settings → API** (or the
   **Connect** dialog). You need exactly two things:
   - **Project URL** → `VITE_SUPABASE_URL`
   - **anon / publishable key** → `VITE_SUPABASE_ANON_KEY`

   Ignore the service-role key entirely.
5. **Auth settings** (**Authentication → URL Configuration**):
   - **Site URL:** your live site URL once deployed, e.g.
     `https://trnspttr.pages.dev` (update it after step 3 below; use
     `http://localhost:5173` while testing locally).
   - **Redirect URLs:** add `http://localhost:5173/**` for local testing and
     `https://trnspttr.pages.dev/**` (and your custom domain if you add one).
   - Email confirmation is your choice under **Authentication → Providers →
     Email**. Leaving "Confirm email" on is safer; turning it off makes the
     first friends' test smoother.

## 2. Run it locally (optional but recommended)

```bash
npm install
npm run dev            # http://localhost:5173
```

A local `.env.local` with Gordon's real project URL and publishable key is
already in this folder (gitignored). On a fresh clone, copy `.env.example`
to `.env.local` and fill in the two values from "Gordon's actual project
values" above.

Without a `.env`, the app shows a friendly "not connected yet" setup screen.

Sign up through the app using your bootstrap invite code, then make yourself
admin in the Supabase SQL Editor (use your username):

```sql
update public.profiles set is_admin = true where username = 'your_username';
```

Log out and back in. You should now see **Admin — invite codes** and
**Admin — reports** on the Profile tab.

## 3. Put the code on GitHub

1. On [github.com](https://github.com) as **gordonwilliams**, create a new
   repository named **`trnspttr`**
   (https://github.com/gordonwilliams/trnspttr). **Do not** initialise it
   with a README (this folder already has one). Public or private both work
   with Cloudflare Pages.
2. In this folder:

   ```bash
   git init
   git add .
   git commit -m "TRNSPTTR public app"
   git branch -M main
   git remote add origin https://github.com/gordonwilliams/trnspttr.git
   git push -u origin main
   ```

   `.gitignore` already excludes `.env`, `node_modules` and `dist`, so your
   keys stay out of GitHub. Double-check with `git status` before pushing
   that `.env` is not listed.

## 4. Deploy on Cloudflare Pages

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), go to
   **Workers & Pages → Create → Pages → Connect to Git** and authorise
   GitHub, then pick the `trnspttr` repository.
2. Build settings:
   - **Framework preset:** Vite (or None)
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Under **Environment variables** (Production, and Preview if you like),
   add exactly these two variables with these values:

   | Variable name | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://nwchirihrxzedskiiitc.supabase.co` |
   | `VITE_SUPABASE_ANON_KEY` | `<publishable key from Supabase Project Settings → API>` |

   (Publishable/anon key only — never the service-role key or database
   password.)
4. **Save and Deploy.** You will get a URL like
   `https://trnspttr.pages.dev`. Every push to `main` redeploys automatically.
5. Go back to Supabase **Authentication → URL Configuration** and set the
   Site URL / Redirect URLs to this live URL (step 1.5).
6. Open the live site, log in, post a test sighting, and check the map pin,
   photo, comments and chat all work. Then delete the test sighting if you like.

### Custom domain (optional)

Buy a domain (e.g. via Cloudflare Registrar) and attach it in
**Workers & Pages → trnspttr → Custom domains**. Then update the Supabase
Auth Site URL / Redirect URLs to the new domain as well. A domain is the
only part that definitely costs money; everything else can start free.

## 5. Invite your friends

1. In the app, go to **Profile → Admin — invite codes**, choose how many
   sign-ups the code allows, add a note, and create it.
2. Send the code and the site link to friends privately (not in a public
   post). They tap **Sign up with invite**, enter the code, pick a username,
   and they are in.
3. You can also create codes in SQL:

   ```sql
   insert into public.invite_codes (code, note, max_uses, expires_at)
   values ('FRIENDS-2026', 'First friends batch', 10, now() + interval '90 days');
   ```

4. Moderation: you (admin) can delete any sighting/comment/chat message in
   the app, and review member reports under **Profile → Admin — reports**.

## Free-tier limits & caveats (as planned, Dec 2026)

- **Supabase Free:** 500 MB database, 1 GB photo storage, 50,000 monthly
  active users. Photos are compressed in the browser before upload, so 1 GB
  holds roughly a few thousand sightings. **Free projects pause after about
  a week of inactivity** — if nobody uses TRNSPTTR for a week, logins/data
  stop until you click **Restore** in the Supabase dashboard (data is kept).
  Regular use by friends avoids this; Supabase Pro (from US$25/month)
  removes pausing and adds backups and much more storage.
- **Cloudflare Pages Free:** static hosting requests are free/unlimited;
  500 builds/month is far more than this project needs.
- **OpenStreetMap tiles** are free with attribution (already shown on the
  map). If TRNSPTTR ever gets very popular, switch to a paid tile provider
  per the OSM tile usage policy.
- Backups: export the database occasionally from Supabase
  (**Database → Backups**, or `pg_dump`) once real sightings matter to you.

## Project layout

```
src/
  App.tsx                  tabs, feed, map screen, report/legal dialogs
  components/
    Auth.tsx               log in / invite sign-up
    MapView.tsx            Leaflet map, pins, tap-to-place picker
    SightingForm.tsx       upload/edit (compress + strip EXIF, pin, approx toggle)
    SightingDetail.tsx     photo, details, comments, edit/delete/report
    Chat.tsx               realtime shared chat room
    ProfilePanel.tsx       profile, admin invite codes + reports
    Legal.tsx              community rules / privacy / terms
  lib/
    supabase.ts            client from env vars (anon key only)
    image.ts               photo compression / EXIF stripping
    types.ts               shared types
supabase/migrations/       SQL to run in the Supabase SQL editor
.env.example               the two env vars the app needs
```

## Privacy & safety notes

- Photo EXIF/GPS is stripped in the browser; the only published location is
  the pin a member deliberately places, with an approximate (~1 km) option.
- Photos live in a **private** bucket and are shown via short-lived signed
  URLs to logged-in members only.
- Sightings/comments/chat are readable by logged-in members only, not the
  public internet.
- Community rules, privacy and terms pages are built into the app footer —
  adjust the wording if you open sign-ups beyond friends.
