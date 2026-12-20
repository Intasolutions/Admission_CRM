export const colors = {
  bg: '#f1f5f9',
  card: '#ffffff',
  text: '#0f172a',
  muted: '#64748b',
  border: '#e2e8f0',
  primary: '#1d4ed8',
  primaryText: '#ffffff',
  danger: '#dc2626',
  dangerBg: '#fef2f2',
  warn: '#d97706',
  warnBg: '#fffbeb',
  ok: '#16a34a',
  okBg: '#f0fdf4',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

/** "3 days ago", "in 2 hours", "10 Jan, 4:30 pm" in words a person says. */
export function when(iso?: string | null): string {
  if (!iso) return 'never';
  const d = new Date(iso);
  const diff = d.getTime() - Date.now();
  const mins = Math.round(Math.abs(diff) / 60000);
  const label =
    mins < 1 ? 'just now' : mins < 60 ? `${mins} min` : mins < 60 * 24 ? `${Math.round(mins / 60)} h` : `${Math.round(mins / 1440)} d`;
  if (mins < 1) return label;
  return diff < 0 ? `${label} ago` : `in ${label}`;
}

export function clock(iso?: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}
