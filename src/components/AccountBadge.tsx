import { effectiveAccountType, type Profile } from '../lib/types';

const BADGES = {
  admin: { label: '★ Admin', className: 'badge-admin' },
  contributor: { label: '🎬 Contributor', className: 'badge-contributor' },
  supporter: { label: '💛 Supporter', className: 'badge-supporter' },
  member: { label: 'Member', className: 'badge-member' },
} as const;

export default function AccountBadge({ profile }: { profile?: Profile | null }) {
  if (!profile) return null;
  const badge = BADGES[effectiveAccountType(profile)];
  return <span className={`account-badge ${badge.className}`}>{badge.label}</span>;
}
