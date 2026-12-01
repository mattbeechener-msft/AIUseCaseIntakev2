import { MS_COLORS } from '../domain.ts';
import { SECURITY_BASE as B, reviewStatuses } from './security.ts';

export function reviewPresentation(status: number | null, blocked = false) {
  const label = status === null ? 'Not assessed' : reviewStatuses[status] ?? 'Unknown review state';
  if (blocked) return { label: `Blocked - ${label}`, color: MS_COLORS.red };
  const colors: Record<number, string> = {
    [B]: MS_COLORS.green, [B + 1]: MS_COLORS.blue, [B + 2]: MS_COLORS.red,
    [B + 3]: MS_COLORS.yellow, [B + 4]: MS_COLORS.blue, [B + 5]: MS_COLORS.green,
    [B + 6]: MS_COLORS.yellow, [B + 7]: MS_COLORS.red, [B + 8]: MS_COLORS.blue,
  };
  return { label, color: status === null ? MS_COLORS.grey : colors[status] ?? MS_COLORS.grey };
}
