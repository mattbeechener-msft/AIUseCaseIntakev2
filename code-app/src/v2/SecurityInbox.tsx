import type { CSSProperties } from 'react';
import { CreditPill, Pill, ToolBadge } from '../components/Shared';
import { formatDate } from '../components/viewUtils';
import type { UseCaseRecord } from '../domain';
import type { Assessment, SecurityReview } from './security';
import { reviewPresentation } from './securityAppearance';

export function SecurityReviewPill({ status, blocked = false }: { status: number | null; blocked?: boolean }) {
  const presentation = reviewPresentation(status, blocked);
  return <Pill label={presentation.label} color={presentation.color} />;
}

export function SecurityInbox({ records, reviews, assessments, open }: { records: UseCaseRecord[]; reviews: SecurityReview[]; assessments: Assessment[]; open: (id: string) => void }) {
  return <div className="ucList v2-security-list" role="table" aria-label="Security review inbox">
    <div className="ucList__head" role="row"><span role="columnheader">ID</span><span role="columnheader">Idea</span><span role="columnheader">Security review</span><span role="columnheader">Recommended tool</span><span role="columnheader">Credit band</span><span role="columnheader">Submitted</span></div>
    {records.map(record => {
      const review = reviews.find(row => row.useCaseId === record.id);
      const count = assessments.filter(row => row.useCaseId === record.id).length;
      const { color } = reviewPresentation(review?.status ?? null, review?.blocked);
      return <button className="ucRow v2-security-row" style={{ '--review-color': color } as CSSProperties} type="button" role="row" key={record.id} aria-label={`Open security review ${record.number ?? ''}: ${record.title}`} onClick={() => open(record.id)}>
        <span className="ucRow__id" role="cell">{record.number ?? 'New'}</span>
        <span className="ucRow__idea" role="cell"><strong title={record.title}>{record.title}</strong><small>{count} connector assessment{count === 1 ? '' : 's'} / {record.submitterEmail || 'Unknown submitter'}</small></span>
        <span role="cell" data-label="Security review"><SecurityReviewPill status={review?.status ?? null} blocked={review?.blocked} /></span>
        <span role="cell" data-label="Tool"><ToolBadge tool={record.finalTool ?? record.recommendedTool} /></span>
        <span role="cell" data-label="Credit"><CreditPill credit={record.creditBand} /></span>
        <span className="ucRow__date" role="cell">{formatDate(record.createdOn)}</span>
      </button>;
    })}
  </div>;
}
