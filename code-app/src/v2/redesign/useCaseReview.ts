// Loads, synchronises and saves the domain reviews behind the case page (same receipts as the earlier journey).
import { useCallback, useEffect, useRef, useState } from 'react';
import { JOURNEY_VERSION, type DomainReview, type ReviewState } from '../assessmentModel';
import { loadAssessment, loadDomainReviews, loadProductConfiguration, saveDomainReview, type ProductConfiguration } from '../productData';
import { isPreparingJourney, JOURNEY_SETUP_SYNC_MS, JOURNEY_SETUP_WINDOW_MS, JOURNEY_SYNC_MS } from '../journeySync';
import { suggestionsLoading } from '../connectorPolicy';
import { refreshCaseConnectors } from '../guidedData';
import { current } from '../workspaceStore';

/** After a save the coordinator hands the case on in the background; poll quickly until then so the tracker catches up. */
export function followUpWindow(state: ReviewState) {
  return state === 'completed' ? 120000 : 30000;
}

export function savedMessage(domain: DomainReview['domain'], state: ReviewState) {
  if (state === 'completed') return domain === 'decision' ? 'Final decision recorded. Email delivery follows the organisation notification settings.' : 'Review complete and recorded. The next stage opens automatically, usually within a minute.';
  if (state === 'needs-reassessment') return domain === 'decision' ? 'Decision reopened. Record the updated decision when you are ready; the previous decision stays in place until then.' : 'Review reopened for an update. Make your changes and complete the review again; the final decision then needs re-recording.';
  return state === 'needs-information' ? 'Marked as needing information.' : 'Saved.';
}

export function useCaseReview(useCaseId: string, canReadReviews: boolean, paused: boolean) {
  const [configuration, setConfiguration] = useState<ProductConfiguration | null>(null);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const saving = useRef(false);
  const hold = useRef(paused);
  const followUntil = useRef(0);
  const kick = useRef<() => void>(() => undefined);
  useEffect(() => { hold.current = paused; }, [paused]);

  const load = useCallback(async () => {
    const [snapshot, config] = await Promise.all([loadAssessment(useCaseId), loadProductConfiguration()]);
    setConfiguration(config);
    if (snapshot.cycle && snapshot.journeyVersion === JOURNEY_VERSION) {
      const cycle = snapshot.cycle;
      await Promise.all([
        canReadReviews ? loadDomainReviews(useCaseId, cycle) : null,
        // Connector suggestions arrive after the page opens; a failed read leaves the shown plan as it was.
        refreshCaseConnectors(useCaseId, cycle).catch(failure => console.error('The connector plan could not be refreshed.', failure)),
      ]);
    }
    return snapshot;
  }, [useCaseId, canReadReviews]);

  useEffect(() => {
    let stopped = false; let running = false; let timer: ReturnType<typeof setTimeout>; const started = Date.now();
    async function tick() {
      if (stopped || running) return;
      running = true; clearTimeout(timer);
      let preparing = false; let waiting = false;
      if (!hold.current && !saving.current && document.visibilityState === 'visible') {
        setSyncing(true);
        try {
          const snapshot = await load(); preparing = isPreparingJourney(snapshot) && !snapshot.error;
          const state = current();
          waiting = suggestionsLoading(snapshot, preparing, state.submittedSystems?.[useCaseId] ?? 0, state.connectorPlans.filter(row => row.useCaseId === useCaseId));
          if (!stopped) setError('');
        }
        catch (failure) { if (!stopped) setError(failure instanceof Error ? failure.message : 'Automatic updates could not be loaded. Your unsaved entries are kept.'); }
        finally { if (!stopped) setSyncing(false); }
      }
      running = false;
      const fast = ((preparing || waiting) && Date.now() - started < JOURNEY_SETUP_WINDOW_MS) || Date.now() < followUntil.current;
      if (!stopped) timer = setTimeout(() => void tick(), fast ? JOURNEY_SETUP_SYNC_MS : JOURNEY_SYNC_MS);
    }
    kick.current = () => void tick();
    // Checks are skipped while the tab is hidden; returning to it catches up at once instead of at the next interval.
    const returned = () => { if (document.visibilityState === 'visible') void tick(); };
    document.addEventListener('visibilitychange', returned);
    void tick();
    return () => { stopped = true; clearTimeout(timer); kick.current = () => undefined; document.removeEventListener('visibilitychange', returned); };
  }, [load, useCaseId]);

  /** Saves the review. Completions, information requests and reopen requests return once the validation flow has applied
   * them (or is still running). Step saves (`background`) return as soon as the request is stored: the page moves on and
   * confirms in the background, and a rejected step shows its reason on the step. Hand-off always happens in the background. */
  const submit = useCallback(async (review: DomainReview, state: ReviewState, options: { background?: boolean } = {}): Promise<string> => {
    const next = { ...review, state };
    saving.current = true;
    let message = 'Saved. Validation is still running and this page updates automatically. Do not submit again while it is pending.';
    try {
      const revision = await saveDomainReview(next);
      if (options.background) {
        followUntil.current = Date.now() + followUpWindow(state);
        return savedMessage(next.domain, state);
      }
      for (let attempt = 0; attempt < 30; attempt++) {
        const rows = await loadDomainReviews(useCaseId, next.cycle);
        const row = rows.find(item => item.id === next.id);
        if (!row) throw new Error('This review is no longer in your team access. Reopen the case or contact the Solutioning team.');
        if (row.appliedRevision === revision) { message = savedMessage(next.domain, state); break; }
        if (row.processedRevision === revision && (row.processing.startsWith('Not applied.') || row.processing.startsWith('Domain processing failed.') || row.processing.startsWith('Guided review processing failed.'))) throw new Error(row.processing);
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      followUntil.current = Date.now() + followUpWindow(state);
      return message;
    } finally {
      saving.current = false;
      if (followUntil.current > Date.now()) kick.current();
    }
  }, [useCaseId]);

  const reviewFor = (domain: DomainReview['domain']) => {
    const state = current(); const cycle = state.snapshots[useCaseId]?.cycle;
    return state.reviews.find(row => row.useCaseId === useCaseId && row.cycle === cycle && row.domain === domain) ?? null;
  };
  return { configuration, error, syncing, submit, reviewFor, reload: load };
}
