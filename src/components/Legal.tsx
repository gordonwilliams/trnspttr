export type LegalPage = 'rules' | 'privacy' | 'terms';

export default function Legal({ page }: { page: LegalPage }) {
  if (page === 'rules') {
    return (
      <div className="legal">
        <h2>Community rules</h2>
        <p>TRNSPTTR is a friendly spot for people who love trains. New members are approved by the admin before they can post. Keep it friendly:</p>
        <ul>
          <li><strong>Stay safe and legal.</strong> Never trespass on rail corridors, climb on equipment, or put yourself or others at risk for a photo. Spot from public places and obey signs and staff directions.</li>
          <li><strong>Only post your own photos</strong> (or photos you have permission to share). Credit the photographer if it is not you.</li>
          <li><strong>Be kind.</strong> No abuse, harassment, hate speech, spam or advertising. Disagree about loco classes all you like — respectfully.</li>
          <li><strong>Protect privacy.</strong> Do not post other people’s personal details, number plates, or photos that clearly identify children. Use the approximate pin if a precise location would identify your home or routine.</li>
          <li><strong>Accurate sightings.</strong> Describe what you actually saw, where and when. Mark guesses as guesses.</li>
          <li>Admins may remove content or accounts that break these rules. Use the <strong>Report</strong> button if you see something that should not be here.</li>
        </ul>
      </div>
    );
  }
  if (page === 'privacy') {
    return (
      <div className="legal">
        <h2>Privacy</h2>
        <p>Plain English summary of what TRNSPTTR stores and why.</p>
        <h3>What we store</h3>
        <ul>
          <li>Your email address and password (handled by Supabase Auth; passwords are hashed, never stored in plain text).</li>
          <li>Your username and display name.</li>
          <li>What you tell us when you join: home state and nearest town, how you heard about TRNSPTTR, what you spot, and anything you write about yourself. This helps the admin approve new members and is visible to logged-in members.</li>
          <li>Sightings you post: photo, title, description, loco details, location name, map pin and date/time.</li>
          <li>Comments and chat messages you send, and reports you make.</li>
        </ul>
        <h3>Location and photos</h3>
        <p>
          Photos are compressed and re-encoded in your browser before upload, which strips EXIF
          metadata including GPS. The only location published is the pin you deliberately place,
          and you can choose an approximate pin (rounded to about a kilometre). Map tiles come
          from OpenStreetMap, so your browser contacts their tile servers when viewing the map.
        </p>
        <h3>Who can see it</h3>
        <p>
          Sightings, comments and chat are visible to logged-in members,
          not the general public. New accounts can look around straight away but cannot post
          until the admin approves them. Photos sit in private storage and are shown via short-lived links.
          Data is hosted by Supabase (Sydney region if selected at setup) and the website is served
          by Cloudflare.
        </p>
        <h3>Your choices</h3>
        <p>
          You can edit or delete your own sightings, comments and chat messages at any time. To
          delete your whole account and data, contact the admin. We do not sell personal information
          or use it for advertising.
        </p>
      </div>
    );
  }
  return (
    <div className="legal">
      <h2>Terms of use</h2>
      <ul>
        <li>TRNSPTTR is a hobby community provided as-is, without warranties. It may change or close; keep your own copies of photos you care about.</li>
        <li>You keep copyright in your photos. By posting, you give TRNSPTTR permission to display them to members within the app.</li>
        <li>You are responsible for what you post and for spotting safely and lawfully. TRNSPTTR is not affiliated with any railway operator.</li>
        <li>Anyone may apply to join; new accounts need admin approval before posting, and invite codes skip that queue. Do not share your login or invite codes publicly. Admins may reject, suspend or remove accounts that break the community rules.</li>
        <li>Nothing here limits rights you have under Australian consumer law.</li>
      </ul>
    </div>
  );
}
