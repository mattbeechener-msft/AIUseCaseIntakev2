import { useState, type ReactNode } from 'react';
import { saveReview } from '../dataverse';
import {
  AUDIENCE_LABELS,
  CAPABILITY_LABELS,
  CHANNEL_LABELS,
  CREDIT_LABELS,
  CreditBand,
  DATA_SOURCE_LABELS,
  FREQUENCY_LABELS,
  LEVEL_LABELS,
  LICENCE_LABELS,
  PREDICTABILITY_LABELS,
  SENSITIVITY_LABELS,
  STATUS_LABELS,
  STATUS_OPTIONS,
  SYSTEM_ACCESS_LABELS,
  SYSTEM_TYPE_LABELS,
  TOOL_LABELS,
  TOOL_OPTIONS,
  URGENCY_LABELS,
  USERS_BAND_LABELS,
  YES_NO_UNKNOWN_LABELS,
  Status,
  labelFor,
  labelsFor,
  type AppConfig,
  type UseCaseRecord,
} from '../domain';
import { CreditPill, Empty, Fact, Info, StatusPill, Tags, ToolBadge } from './Shared';
import { formatDate, formatNumber } from './viewUtils';
import { Glyph } from '../v2/Icons';
import { profileIcon } from '../v2/profileIcons';

export function Recommendation({ record, config }: { record: UseCaseRecord; config: AppConfig }) {
  const bands = [CreditBand.Included, CreditBand.Low, CreditBand.Medium, CreditBand.High];
  return (
    <section className="panel rec tools-credits-summary" aria-label="Tools and credits recommendation">
      <div className="guided-section-head">
        <div><h3 className="section-title"><Glyph name="platform" />Tools & credits</h3><p className="guided-hint">The proposed solution, its planning forecast and the assumptions to validate.</p></div>
        <span className="solution-source"><Glyph name="book" />{record.rubricVersion ?? 'Intake recommendation'}</span>
      </div>
      <div className="solution-overview">
        <div className="solution-options">
          <article className="solution-recommended"><span className="solution-icon"><Glyph name="platform" /></span><div><small>Recommended solution</small><strong>{labelFor(TOOL_LABELS, record.recommendedTool, 'Not yet confirmed')}</strong></div></article>
          <article className="solution-alternative"><span className="solution-icon"><Glyph name="help" /></span><div><small>Alternative</small><strong>{labelFor(TOOL_LABELS, record.alternativeTool, 'Not yet confirmed')}</strong></div></article>
        </div>
        <div className="solution-credit-forecast">
          <div className="solution-credit-heading"><span><Glyph name="cash" />Forecast credits / month</span><strong>{formatNumber(record.estimatedMonthlyCredits)}</strong></div>
          <div className="credit-band-graphic" role="img" aria-label={`Credit band: ${labelFor(CREDIT_LABELS, record.creditBand)}`}>
            {bands.map((band, index) => <div key={band} aria-hidden="true" className={`credit-band-segment credit-band-${index} ${record.creditBand === band ? 'is-current' : ''}`}><span /><strong>{['Included', 'Low', 'Medium', 'High'][index]}</strong><small>{record.creditBand === band ? 'Current estimate' : '\u00a0'}</small></div>)}
          </div>
          <p className="guided-hint"><Glyph name="flag" />Indicative planning estimate, not a quote or measured consumption.</p>
        </div>
      </div>
      <div className="solution-facts facts">
        <Fact label="Complexity" icon="settings" value={labelFor(LEVEL_LABELS, record.complexity)} />
        <Fact label="Confidence" icon="help" value={labelFor(LEVEL_LABELS, record.confidence)} />
        <Fact label="Value score" icon="value" value={formatNumber(record.valueScore)} />
        <Fact label="Feasibility score" icon="platform" value={formatNumber(record.feasibilityScore)} />
        <Fact label="Priority score" icon="flag" value={formatNumber(record.priorityScore)} />
        <Fact label="M365 Copilot licences" icon="people" value={labelFor(LICENCE_LABELS, record.copilotLicence)} />
      </div>
      <div className="solution-notes">
        <section><h4><Glyph name="outcome" />Why this approach</h4><p>{record.rationale || 'The recommendation rationale has not yet been provided.'}</p></section>
        <section><h4><Glyph name="cash" />Credit drivers</h4><p>{record.creditDrivers || 'Credit drivers have not yet been confirmed.'}</p></section>
        <section className="solution-open-questions"><h4><Glyph name="flag" />Assumptions & open questions</h4><p>{record.assumptions || 'Confirm the solution assumptions during review.'}</p></section>
      </div>
      <div className="links">
        <a href={config.toolGuideUrl} target="_blank" rel="noreferrer">
          <Glyph name="book" />Tool guidance
        </a>
        <a href={config.creditsGuideUrl} target="_blank" rel="noreferrer">
          <Glyph name="cash" />Credits & licensing guidance
        </a>
      </div>
    </section>
  );
}

function Systems({ record }: { record: UseCaseRecord }) {
  return (
    <section className="panel">
      <h3 className="section-title"><Glyph name="connector" />Target systems</h3>
      {record.systems.length ? (
        <div className="systems">
          {record.systems.map((system) => (
            <article key={system.id}>
              <b>{system.name}</b>
              <span>{labelFor(SYSTEM_TYPE_LABELS, system.type)}</span>
              <span>
                {labelFor(SYSTEM_ACCESS_LABELS, system.access)} · Connector:{' '}
                {labelFor(YES_NO_UNKNOWN_LABELS, system.connectorAvailable)}
              </span>
            </article>
          ))}
        </div>
      ) : (
        <Empty title="No target systems listed" />
      )}
    </section>
  );
}

function Review({
  record,
  reviewerEmail,
  saved,
  dirtyChanged,
}: {
  record: UseCaseRecord;
  reviewerEmail: string;
  saved: () => Promise<void>;
  dirtyChanged: (value: boolean) => void;
}) {
  const [status, setStatus] = useState<number>(record.status ?? Status.InReview);
  const [finalTool, setFinalTool] = useState<number>(
    record.finalTool ?? record.recommendedTool ?? TOOL_OPTIONS[0],
  );
  const [notes, setNotes] = useState(record.reviewerNotes ?? '');
  const [info, setInfo] = useState(record.infoNeeded ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      await saveReview(record, { status, finalTool, reviewerNotes: notes, infoNeeded: info, reviewerEmail });
      await saved();
      dirtyChanged(false);
      setMessage('Saved review changes.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save review changes.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel review">
      <h3 className="section-title"><Glyph name="check" />Delivery lifecycle & coordination</h3>
      <p className="muted">This existing delivery status is separate from the solutioning, security and finance assessment journey above. Saving it does not complete a domain review.</p>
      <div className="formGrid">
        <label>
          <span>Delivery status</span>
          <select value={status} onChange={(event) => { setStatus(Number(event.target.value)); dirtyChanged(true); }}>
            {STATUS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {STATUS_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Final tool</span>
          <select value={finalTool} onChange={(event) => { setFinalTool(Number(event.target.value)); dirtyChanged(true); }}>
            {TOOL_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {TOOL_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        <span>Reviewer notes</span>
        <textarea rows={4} value={notes} onChange={(event) => { setNotes(event.target.value); dirtyChanged(true); }} />
      </label>
      <label>
        <span>Information needed</span>
        <textarea rows={3} value={info} onChange={(event) => { setInfo(event.target.value); dirtyChanged(true); }} />
      </label>
      <p className="muted">
        Saving stamps reviewed by {reviewerEmail || 'the current user'}. Approved or declined decisions also
        stamp today.
      </p>
      <button className="btn primary" type="button" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Saving…' : 'Save lifecycle & notes'}
      </button>
      {message ? <p className="formMsg">{message}</p> : null}
    </section>
  );
}

export function Detail({
  record,
  config,
  reviewerEmail,
  canReview,
  back,
  saved,
  dirtyChanged,
  embedded = false,
  systemsContent,
}: {
  record: UseCaseRecord;
  config: AppConfig;
  reviewerEmail: string;
  canReview: boolean;
  back: () => void;
  saved: () => Promise<void>;
  dirtyChanged: (value: boolean) => void;
  embedded?: boolean;
  systemsContent?: ReactNode;
}) {
  return (
    <div className="stack">
      {!embedded && <><button className="btn ghost" type="button" onClick={back}>
        <Glyph name="back" />Back to use cases
      </button>
      <section className="panel detailHero">
        <div>
          <p className="eyebrow">{record.number ?? 'Use case'}</p>
          <h2>{record.title}</h2>
          <p className="muted">
            Submitted by {record.submitterEmail || 'unknown'} · {formatDate(record.createdOn)}
          </p>
        </div>
        <div className="badges">
          <StatusPill status={record.status} />
          <ToolBadge tool={record.finalTool ?? record.recommendedTool} />
          <CreditPill credit={record.creditBand} />
        </div>
      </section></>}

      <div className="detailGrid">
        <Recommendation record={record} config={config} />
        <section className="panel">
          <h3 className="section-title"><Glyph name="outcome" />The idea in plain language</h3>
          <Info label="Problem to solve" value={record.problemStatement} />
          <Info label="Desired outcome" value={record.desiredOutcome} />
          <Info label="Current process" value={record.currentProcess} />
          <Info label="Example request or trigger" value={record.exampleRequest} />
          <Info label="Conversation summary" value={record.conversationSummary} />
        </section>

        <section className="panel">
          <h3 className="section-title"><Glyph name="people" />Profile</h3>
          <div className="facts">
            <Fact label="Audience" icon={profileIcon('audience', record.audience)} value={labelFor(AUDIENCE_LABELS, record.audience)} />
            <Fact label="Users" icon="people" value={labelFor(USERS_BAND_LABELS, record.usersBand)} />
            <Fact label="Frequency" icon="clock" value={labelFor(FREQUENCY_LABELS, record.usageFrequency)} />
            <Fact label="Channel" icon={profileIcon('channel', record.usageChannel)} value={labelFor(CHANNEL_LABELS, record.usageChannel)} />
            <Fact label="M365 Copilot" icon="platform" value={labelFor(LICENCE_LABELS, record.copilotLicence)} />
            <Fact label="Sensitivity" icon={profileIcon('sensitivity', record.sensitivity)} value={labelFor(SENSITIVITY_LABELS, record.sensitivity)} />
            <Fact label="Urgency" icon={profileIcon('urgency', record.urgency)} value={labelFor(URGENCY_LABELS, record.urgency)} />
            <Fact label="Predictability" icon="list" value={labelFor(PREDICTABILITY_LABELS, record.predictability)} />
            <Fact
              label="Document heavy"
              icon="book"
              value={record.documentHeavy === null ? 'Not set' : record.documentHeavy ? 'Yes' : 'No'}
            />
            <Fact label="Hours saved / month" icon="clock" value={formatNumber(record.hoursSavedPerMonth)} />
          </div>
          <Tags title="Data sources" tags={labelsFor(DATA_SOURCE_LABELS, record.dataSources)} />
          <Tags title="Capabilities" tags={labelsFor(CAPABILITY_LABELS, record.capabilities)} />
        </section>

        {systemsContent ?? <Systems record={record} />}
        {!canReview && record.infoNeeded ? (
          <section className="panel warning">
            <h3 className="section-title"><Glyph name="outcome" />Information requested</h3>
            <p>{record.infoNeeded}</p>
          </section>
        ) : null}
        {canReview ? <Review key={record.id} record={record} reviewerEmail={reviewerEmail} saved={saved} dirtyChanged={dirtyChanged} /> : null}
      </div>
    </div>
  );
}
