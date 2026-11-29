export const money = (value: number | null | undefined) =>
  `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Number(value ?? 0))}`;

export const compactMoney = (value: number | null | undefined) => {
  const n = Number(value ?? 0);
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)} Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)} L`;
  if (Math.abs(n) >= 1e3) return `₹${(n / 1e3).toFixed(1)}k`;
  return money(n);
};

export const initials = (name: string) =>
  name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

export const dateShort = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '—';

export const dateTime = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';

export const relative = (value: string | null | undefined) => {
  if (!value) return '—';
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60000);
  if (Math.abs(minutes) < 1) return 'just now';
  if (Math.abs(minutes) < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 30) return `${days}d ago`;
  return dateShort(value);
};

export const pct = (value: number) => `${Math.round(value)}%`;

export type Tone = 'violet' | 'green' | 'amber' | 'rose' | 'slate' | 'pink';

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: 'slate',
  SUBMITTED: 'violet',
  POLICY_VERIFICATION: 'violet',
  DOCUMENTS_REQUIRED: 'amber',
  DOCUMENT_REVIEW: 'violet',
  ADJUSTER_ASSIGNMENT: 'violet',
  INVESTIGATION: 'violet',
  RESERVE_APPROVAL: 'amber',
  COMPLIANCE_REVIEW: 'pink',
  SETTLEMENT_APPROVAL: 'violet',
  PAYMENT_PENDING: 'amber',
  PAYMENT_FAILED: 'rose',
  PAID: 'green',
  CLOSED: 'green',
  REJECTED: 'rose',
  REOPENED: 'amber',
  ON_HOLD: 'slate',
  OPEN: 'violet',
  DONE: 'green',
};

export const statusTone = (status: string): Tone => STATUS_TONE[status] ?? 'slate';

export const slaLabel = (remainingHours: number) => {
  if (remainingHours < 0) return `${Math.abs(Math.round(remainingHours))}h overdue`;
  if (remainingHours < 24) return `${Math.max(1, Math.round(remainingHours))}h left`;
  return `${Math.round(remainingHours / 24)}d left`;
};

export const titleCase = (value: string) =>
  value
    .toLowerCase()
    .split(/[_\s]+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
