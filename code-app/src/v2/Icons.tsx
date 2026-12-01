import type { SVGProps } from 'react';
import { IconRefresh } from '../icons';

export type GlyphName = 'download' | 'upload' | 'value' | 'cash' | 'people' | 'cost' | 'clock' | 'security' | 'settings' | 'matrix' | 'check' | 'alert' | 'outcome' | 'overview' | 'cases' | 'new' | 'progress' | 'decline' | 'connector' | 'book' | 'send' | 'list' | 'platform' | 'mail' | 'teams' | 'back' | 'refresh' | 'globe' | 'lock' | 'flag' | 'help' | 'calendar';
const paths: Record<Exclude<GlyphName, 'refresh'>, string> = {
  download: 'M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14',
  upload: 'M12 20V9m0 0l-4.5 4.5M12 9l4.5 4.5M5 4h14',
  value: 'M3 20V4m0 16h18M6 16l5-6 4 3 6-8m-5 0h5v5',
  cash: 'M3 5h18v14H3zM7 9h.01M17 15h.01M12 8v8m-2-6h3a1 1 0 010 2h-2a1 1 0 000 2h3',
  people: 'M9 10a3 3 0 100-6 3 3 0 000 6M3 21v-4a6 6 0 0112 0v4m1-17a3 3 0 010 6m2 4a5 5 0 013 4v3',
  cost: 'M3 7h18v14H3zM8 7V3h8v4M3 12h18m-12 0v3h6v-3',
  clock: 'M12 3a9 9 0 110 18 9 9 0 010-18m0 4v5l4 2',
  security: 'M12 2l9 4v6c0 5-5 9-9 10C8 21 3 17 3 12V6l9-4m-5 10l3 3 7-7',
  settings: 'M5 3v5m0 4v9M12 3v11m0 4v3M19 3v3m0 4v11M2 8h6v4H2zM9 14h6v4H9zM16 6h6v4h-6z',
  matrix: 'M3 3v18h18M12 3v18M3 12h18M7 6v2m10 8v2',
  check: 'M12 3a9 9 0 110 18 9 9 0 010-18m-5 9l3 3 7-7',
  alert: 'M12 3L2 21h20L12 3m0 6v5m0 3h.01',
  outcome: 'M3 4h18v13h-8l-6 4v-4H3zM7 8h10M7 12h6',
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  cases: 'M3 7h7l2-3h9v16H3zM3 9h18',
  new: 'M12 3v18M3 12h18',
  progress: 'M12 3a9 9 0 019 9m-9 9a9 9 0 01-9-9M12 7v5l4 2M3 4v5h5m13 11v-5h-5',
  decline: 'M12 3a9 9 0 110 18 9 9 0 010-18m-3 6l6 6m0-6l-6 6',
  connector: 'M7 3v5m10-5v5M5 8h14v4a7 7 0 01-7 7v3m-7-10a7 7 0 007 7',
  book: 'M12 5C8 2 4 3 2 4v15c4-2 7-1 10 1m0-15c4-3 8-2 10-1v15c-4-2-7-1-10 1V5',
  send: 'M21 3L3 10l7 3 4 8 7-18M10 13L21 3',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  platform: 'M3 4h18v13H3zM8 21h8m-4-4v4M7 8h10m-10 4h6',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  teams: 'M3 8h13v12H3zM7 11h5m-2-1v7M9 3a2 2 0 110 4 2 2 0 010-4m10 5h3v8h-4m2-13a2 2 0 110 4 2 2 0 010-4',
  back: 'M20 12H4m6-6l-6 6 6 6',
  globe: 'M12 3a9 9 0 110 18 9 9 0 010-18M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  lock: 'M5 10h14v11H5zM8 10V6a4 4 0 018 0v4m-4 4v3',
  flag: 'M5 22V3m0 1c5-4 9 4 15 0v10c-6 4-10-4-15 0',
  help: 'M12 3a9 9 0 110 18 9 9 0 010-18m-3 6a3 3 0 116 0c0 2-3 2-3 5m0 3h.01',
  calendar: 'M4 5h16v16H4zM8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 4h2',
};

export function Glyph({ name, ...props }: SVGProps<SVGSVGElement> & { name: GlyphName }) {
  if (name === 'refresh') return <IconRefresh size={20} {...props} />;
  return <svg data-icon={name} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}><path d={paths[name]} /></svg>;
}
