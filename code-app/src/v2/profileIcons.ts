import { Audience, Sensitivity, Urgency, UsageChannel } from '../domain.ts';
import type { GlyphName } from './Icons';

const classifications: Record<'audience' | 'sensitivity' | 'urgency' | 'channel', Record<number, GlyphName>> = {
  audience: { [Audience.Internal]: 'people', [Audience.External]: 'globe', [Audience.Both]: 'teams' },
  sensitivity: { [Sensitivity.None]: 'book', [Sensitivity.Personal]: 'people', [Sensitivity.Financial]: 'cash', [Sensitivity.Regulated]: 'lock', [Sensitivity.NotSure]: 'help' },
  urgency: { [Urgency.Exploring]: 'book', [Urgency.Within6Months]: 'calendar', [Urgency.Within3Months]: 'clock', [Urgency.AsSoonAsPossible]: 'flag' },
  channel: { [UsageChannel.Teams]: 'teams', [UsageChannel.Microsoft365Copilot]: 'platform', [UsageChannel.PublicWebsite]: 'globe', [UsageChannel.OwnAppOrPortal]: 'platform', [UsageChannel.NotSure]: 'help' },
};

export function profileIcon(kind: keyof typeof classifications, value: number | null): GlyphName {
  return value === null ? 'help' : classifications[kind][value] ?? 'help';
}
