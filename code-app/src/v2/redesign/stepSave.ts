// Lets step forms hand their save to the case page's single action bar (one Save per step).
import { createContext, useContext, useEffect, useRef } from 'react';

export type RegisterSaver = (key: string, save: (() => Promise<void>) | null) => void;
export const StepSaveContext = createContext<RegisterSaver | null>(null);

/** Registers `save` while the form has unsaved changes. Returns true when the form is inside the case page. */
export function useStepSaver(key: string, dirty: boolean, save: () => Promise<void>): boolean {
  const register = useContext(StepSaveContext);
  const latest = useRef(save);
  useEffect(() => { latest.current = save; });
  useEffect(() => {
    if (!register) return;
    register(key, dirty ? () => latest.current() : null);
    return () => register(key, null);
  }, [register, key, dirty]);
  return register !== null;
}

/** Reports a form's unsaved state only when it flips, so reverting an edit clears "Unsaved changes". */
export function useDirtyReport(dirty: boolean, report: (value: boolean) => void) {
  const last = useRef(false);
  useEffect(() => {
    if (last.current === dirty) return;
    last.current = dirty; report(dirty);
  });
}
