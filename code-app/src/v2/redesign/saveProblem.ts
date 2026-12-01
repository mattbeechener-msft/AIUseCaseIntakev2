// What the case page tells a reviewer when a save doesn't go through (shown as a dialog, and kept inline afterwards).

/** Things the reviewer must fix before the save can happen; nothing was sent. */
export class SaveBlocked extends Error {
  readonly items: string[];
  constructor(items: string[]) {
    super(items.join(' '));
    this.name = 'SaveBlocked';
    this.items = items;
  }
}

export interface SaveProblem { title: string; items: string[]; hint: string }

const KEPT = 'Your entries are still on the page, so nothing is lost.';

export function describeSaveProblem(failure: unknown, fallback: string): SaveProblem {
  if (failure instanceof SaveBlocked && failure.items.length) {
    return { title: 'Fix this before you continue', items: failure.items, hint: `${KEPT} Fix ${failure.items.length > 1 ? 'these' : 'this'}, then select the button again.` };
  }
  const message = failure instanceof Error && failure.message.trim() ? failure.message.trim() : fallback;
  return { title: 'This wasn’t saved', items: [message], hint: `${KEPT} Fix the problem, or try again in a moment.` };
}

/** A step that saved but that the background check then didn't accept. */
export function rejectedProblem(reason: string): SaveProblem {
  return { title: 'A saved change wasn’t accepted', items: [reason.trim()], hint: 'Your step was saved, but the check that runs after it didn’t pass. Fix this and save the step again.' };
}
