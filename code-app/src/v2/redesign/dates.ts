// Date helpers for list columns and filters. Dates are compared as local calendar days.
export type DatePreset = 'today' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth' | 'thisYear' | 'custom';
export const DATE_PRESETS: { id: DatePreset; label: string }[] = [
  { id: 'today', label: 'Today' }, { id: 'last7', label: 'Last 7 days' }, { id: 'last30', label: 'Last 30 days' },
  { id: 'thisMonth', label: 'This month' }, { id: 'lastMonth', label: 'Last month' }, { id: 'thisYear', label: 'This year' },
  { id: 'custom', label: 'Custom range' },
];

export const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

export function parseDay(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) throw new Error(`Not a calendar date: ${value}`);
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export const isoDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function formatDay(value: string | Date, locale = 'en-US'): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

export function relativeAge(value: string | Date, now = new Date()): string {
  const date = dayStart(typeof value === 'string' ? new Date(value) : value);
  const days = Math.round((dayStart(now).getTime() - date.getTime()) / 86400000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 31) return `${days} days ago`;
  const months = Math.round(days / 30.4);
  return months < 12 ? `${months} month${months === 1 ? '' : 's'} ago` : `${Math.round(months / 12)} yr ago`;
}

/** Inclusive calendar-day range. `null` means open-ended. */
export function presetRange(preset: DatePreset, now = new Date(), from = '', to = ''): [Date | null, Date | null] {
  const today = dayStart(now);
  const back = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  switch (preset) {
    case 'today': return [today, today];
    case 'last7': return [back(6), today];
    case 'last30': return [back(29), today];
    case 'thisMonth': return [new Date(today.getFullYear(), today.getMonth(), 1), today];
    case 'lastMonth': return [new Date(today.getFullYear(), today.getMonth() - 1, 1), new Date(today.getFullYear(), today.getMonth(), 0)];
    case 'thisYear': return [new Date(today.getFullYear(), 0, 1), today];
    case 'custom': return [from ? parseDay(from) : null, to ? parseDay(to) : null];
  }
}
