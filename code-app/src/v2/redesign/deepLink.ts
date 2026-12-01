// One-shot hand-off of a deep-linked side pane (for example ?pane=actuals from a Finance reminder) to the case page.
let requested: string | null = null;

export function requestPane(value: unknown) {
  requested = typeof value === 'string' ? value : null;
}

export function takeRequestedPane() {
  const value = requested;
  requested = null;
  return value;
}
