import { Bars, Donut } from './Charts';
import { group, isRecent, lastSevenDays, trend } from './chartUtils';
import { Empty, Kpi, UseCaseList } from './Shared';
import { Matrix } from './Matrix';
import { Glyph } from '../v2/Icons';
import { colorCategories } from '../v2/chartPalette';
import {
  AUDIENCE_LABELS,
  CREDIT_COLORS,
  CREDIT_LABELS,
  CREDIT_OPTIONS,
  CreditBand,
  STATUS_COLORS,
  STATUS_LABELS,
  STATUS_OPTIONS,
  Status,
  TOOL_LABELS,
  TOOL_COLORS,
  labelFor,
  type UseCaseRecord,
} from '../domain';

export function Overview({
  records,
  open,
  showMatrix,
  showInbox,
  showOverview,
  matrixView = false,
}: {
  records: UseCaseRecord[];
  open: (record: UseCaseRecord) => void;
  showMatrix: () => void;
  showInbox: () => void;
  showOverview: () => void;
  matrixView?: boolean;
}) {
  const statusData = STATUS_OPTIONS.map((status) => ({
    label: STATUS_LABELS[status],
    count: records.filter((record) => record.status === status).length,
    color: STATUS_COLORS[status],
  }));
  const creditData = CREDIT_OPTIONS.map((credit) => ({
    label: CREDIT_LABELS[credit],
    count: records.filter((record) => record.creditBand === credit).length,
    color: CREDIT_COLORS[credit],
  }));
  const systems = group(
    records.flatMap((record) => record.systems.map((system) => ({ ...record, title: system.name }))),
    (record) => record.title,
  );
  const recent = [...records]
    .sort((a, b) => (b.createdOn ?? '').localeCompare(a.createdOn ?? ''))
    .slice(0, 6);

  return (
    <div className="stack platform-workspace">
      <section className="dashboard-header">
        <div>
          <p className="eyebrow">Solutioning team / Intake and assessment</p>
          <h2 className="page-title"><Glyph name="platform" />Overview</h2>
          <p className="muted">Understand the pipeline, select the right tools and focus review effort where it matters.</p>
        </div>
        <button className="btn" type="button" onClick={showInbox}><Glyph name="cases" />Open use cases</button>
      </section>
      <div className="workspace-tabs" role="group" aria-label="Solutioning dashboard view">
        <button type="button" aria-pressed={!matrixView} onClick={showOverview}><Glyph name="overview" />Intake summary</button>
        <button type="button" aria-pressed={matrixView} onClick={showMatrix}><Glyph name="matrix" />Value vs feasibility</button>
      </div>
      {matrixView ? <Matrix records={records} open={open} /> : <>
      <section className="kpis">
        <Kpi label="Use cases" icon="cases" value={records.length} />
        <Kpi
          label="New this week"
          value={records.filter((record) => isRecent(record.createdOn, lastSevenDays())).length}
          icon="new"
        />
        <Kpi
          label="Awaiting review"
          value={
            records.filter(
              (record) => record.status === Status.Submitted || record.status === Status.InReview,
            ).length
          }
          hint="Submitted + in review"
          icon="progress"
        />
        <Kpi
          label="Needs info"
          value={records.filter((record) => record.status === Status.NeedsInfo).length}
          icon="outcome"
        />
        <Kpi
          label="Approved / in build / live"
          value={
            records.filter((record) =>
              record.status === Status.Approved || record.status === Status.InBuild || record.status === Status.Live,
            ).length
          }
          icon="check"
        />
        <Kpi
          label="High credit band"
          value={records.filter((record) => record.creditBand === CreditBand.High).length}
          icon="cost"
        />
      </section>

      <section className="grid">
        <Donut title="By status" icon="progress" data={statusData} />
        <Donut title="By credit band" icon="cost" data={creditData} />
        <Bars
          title="By recommended tool"
          icon="platform"
          data={colorCategories(group(records, (record) => labelFor(TOOL_LABELS, record.recommendedTool, 'Not assessed')), Object.fromEntries(Object.entries(TOOL_LABELS).map(([key, label]) => [label, TOOL_COLORS[Number(key)]])))}
        />
        <Bars
          title="By audience"
          icon="people"
          data={colorCategories(group(records, (record) => labelFor(AUDIENCE_LABELS, record.audience, 'Not specified')), {
            [AUDIENCE_LABELS[726410000]]: 'var(--chart-blue)', [AUDIENCE_LABELS[726410001]]: 'var(--chart-green)',
            [AUDIENCE_LABELS[726410002]]: 'var(--chart-amber)', 'Not specified': 'var(--chart-slate)',
          })}
        />
        <Bars title="Top target systems" icon="connector" data={colorCategories(systems)} />
        <section className="panel chart">
          <h3 className="section-title"><Glyph name="clock" />Submissions per week</h3>
          <div className="trend">
            {trend(records).map((week) => (
              <span key={week.label}>
                <i style={{ height: `${Math.max(8, week.pct)}%` }} title={`${week.label}: ${week.count}`} />
                <b>{week.label.split(' ')[0]}</b>
              </span>
            ))}
          </div>
        </section>
      </section>

      <section className="panel">
        <div className="panelHead">
          <h3 className="section-title"><Glyph name="new" />Newest use cases</h3>
          <button className="btn ghost" type="button" onClick={showInbox}>
            <Glyph name="cases" />View all use cases
          </button>
        </div>
        {recent.length ? <UseCaseList records={recent} open={open} /> : <Empty title="No submissions yet" />}
      </section>
      </>}
    </div>
  );
}
