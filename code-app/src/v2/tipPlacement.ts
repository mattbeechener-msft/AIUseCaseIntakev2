// Where a tooltip bubble goes: under its anchor, or above it when there is no room below, kept inside the viewport.
export interface Box { left: number; top: number; width: number; height: number }

export function placeTip(anchor: Box, tip: { width: number; height: number }, viewport: { width: number; height: number }, gap = 8) {
  const margin = 8;
  const below = anchor.top + anchor.height + gap;
  const above = below + tip.height > viewport.height - margin && anchor.top - gap - tip.height >= margin;
  const top = above ? anchor.top - gap - tip.height : Math.max(margin, Math.min(below, viewport.height - margin - tip.height));
  const centred = anchor.left + anchor.width / 2 - tip.width / 2;
  const left = Math.max(margin, Math.min(centred, viewport.width - margin - tip.width));
  return { left: Math.round(left), top: Math.round(top), above };
}
