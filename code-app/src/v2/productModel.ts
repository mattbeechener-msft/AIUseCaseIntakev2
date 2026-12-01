export type RoutingDomain = 'platform' | 'security' | 'finance';

export const modeDescriptions = {
  platform: {
    title: 'Solutioning review',
    purpose: 'The solutioning team confirms the business problem, scope, tool fit and benefit baseline, then makes the final decision after the required reviews.',
    on: 'Always included. Every assessment starts here and ends with the final decision by Solutioning.',
  },
  security: {
    title: 'Security review',
    purpose: 'The security team reviews information handling, access, connectors, environment placement and required controls.',
    on: 'On: new assessments must complete the security checklist and record the security outcome before the final decision.',
    off: 'Off: new assessments do not require a security review. Existing assessment requirements and recorded reviews are retained.',
  },
  finance: {
    title: 'Finance review',
    purpose: 'The finance team validates the benefit assumptions, employee rates, recurring costs, project investment and proposed ROI.',
    on: 'On: new assessments must complete the finance checklist and record a finance recommendation before the final decision.',
    off: 'Off: new assessments do not require finance sign-off. Existing financial records, ROI reporting and assessment requirements are retained.',
  },
};

export function visibleRoutingDomains(modes: { security: boolean; finance: boolean }): RoutingDomain[] {
  const domains: RoutingDomain[] = ['platform'];
  if (modes.security) domains.push('security');
  if (modes.finance) domains.push('finance');
  return domains;
}

export const deliveryAudienceHelp = {
  designated: 'Send enabled notifications to one designated person while you review the setup and message wording. Review teams and requesters will not receive those messages. This setting does not turn notifications on.',
  configured: 'Send enabled review prompts to the configured teams or individuals, and final-decision emails to the requester. Each notification must also be switched on below.',
};

export function deliveryEventLabel(event: string | undefined) {
  if (event === 'test' || event === 'delivery-check') return 'Delivery check';
  if (event === 'domain-ready') return 'Review ready';
  if (event === 'decision-ready') return 'Final decision ready';
  if (event === 'assessment-complete') return 'Earlier assessment completion';
  if (event === 'final-decision') return 'Final decision';
  if (event === 'info-needed') return 'Question to requester';
  if (event === 'info-answered') return 'Requester answered';
  if (event === 'domain-reopened') return 'Review reopened';
  if (event === 'decision-update-ready') return 'Decision update needed';
  if (event === 'actuals-due') return 'Actuals due';
  return 'Notification';
}

export function recipientList(value: string) {
  const recipients = [...new Set(value.split(/[;,]/).map(value => value.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length > 20 || recipients.some(value => !/^[^\s<>@;,'"]+@[^\s<>@;,'"]+\.[^\s<>@;,'"]+$/.test(value))) throw new Error('Use at most 20 valid individual email addresses, separated by semicolons. A group ID is not a Teams chat address.');
  return recipients;
}

export function validateDecisionTemplate(subject: string, body: string, enabled: boolean) {
  if (enabled && (!subject.trim() || !body.trim())) throw new Error('Final-decision email requires a subject and message.');
  // Must match the tokens the Notification Dispatcher replaces (scripts/build_domain_flows.py).
  const supportedTokens = ['greeting', 'useCaseNumber', 'useCaseTitle', 'statusLink', 'decision', 'nextSteps'];
  for (const match of `${subject} ${body}`.matchAll(/\{([^}]+)\}/g)) if (!supportedTokens.includes(match[1])) throw new Error(`Unsupported message placeholder: ${match[1]}.`);
  if (enabled && (!body.includes('{decision}') || !body.includes('{nextSteps}'))) throw new Error('Include both {decision} and {nextSteps} so the requester receives the outcome and the solutioning team response.');
}

// Default business-unit teams, system-managed teams and teams named after an app or bot id are not review teams.
export const reviewTeamCandidates = (teams: { teamid: string; name: string; isdefault?: boolean; systemmanaged?: boolean }[]) =>
  teams.filter(team => !team.isdefault && !team.systemmanaged && !/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}(_\d+)?$/i.test(team.name)).map(({ teamid, name }) => ({ teamid, name }));
