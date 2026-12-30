export type AccountType = 'admin' | 'contributor' | 'supporter' | 'member';

export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface Profile {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  /** Short-lived signed URL for avatar_url (a storage path), filled in client-side. */
  avatarUrl?: string;
  is_admin: boolean;
  /** Optional until the account-types migration is applied. */
  account_type?: AccountType | null;
  /** Optional until the open-sign-up migration is applied (absent = approved). */
  approval_status?: ApprovalStatus | null;
  home_state?: string | null;
  home_city?: string | null;
  heard_about?: string | null;
  spot_interests?: string | null;
  about?: string | null;
  rules_agreed_at?: string | null;
  dm_enabled?: boolean;
  email_notifications?: boolean;
  freight_alerts?: boolean;
  allow_tags?: boolean;
  phone_notifications?: boolean;
  created_at: string;
}

export interface Sighting {
  id: string;
  user_id: string;
  title: string;
  description: string;
  loco: string;
  location_name: string;
  latitude: number;
  longitude: number;
  is_approximate: boolean;
  spotted_at: string;
  photo_path: string;
  media_type?: 'photo' | 'video';
  category?: 'passenger' | 'freight' | 'heritage' | 'other';
  created_at: string;
  updated_at: string;
  /** Short-lived signed URL, filled in client-side (bucket is private). */
  photoUrl?: string;
}

export interface CommentRow {
  id: string;
  sighting_id: string;
  user_id: string;
  body: string;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  user_id: string;
  body: string;
  channel: string;
  created_at: string;
}

export interface DirectMessage {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  created_at: string;
}

export interface Report {
  id: string;
  reporter_id: string;
  content_type: 'sighting' | 'comment' | 'chat_message';
  content_id: string;
  reason: string;
  status: 'open' | 'resolved' | 'dismissed';
  created_at: string;
}

export interface InviteCode {
  code: string;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  note: string | null;
  created_at: string;
}

export type ProfileMap = Record<string, Profile>;

export function effectiveAccountType(p?: Profile | null): AccountType {
  if (!p) return 'member';
  if (p.is_admin) return 'admin';
  if (p.account_type && p.account_type !== 'admin') return p.account_type;
  return 'member';
}

/** Pending/rejected members can look around but not post. Pre-migration
 *  profiles have no approval_status and count as approved. */
export function isApproved(p?: Profile | null): boolean {
  if (!p) return false;
  return p.is_admin || !p.approval_status || p.approval_status === 'approved';
}

export function profileName(profiles: ProfileMap, userId: string): string {
  const p = profiles[userId];
  if (!p) return 'A spotter';
  return p.display_name || `@${p.username}`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
