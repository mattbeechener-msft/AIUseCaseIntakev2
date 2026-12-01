// First-run setup: the recommended organization settings and the checklist an administrator follows after importing.
const V = 726410000;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DECISION_EMAIL_SUBJECT = 'Decision on your idea {useCaseNumber}: {decision}';
export const DECISION_EMAIL_BODY = '{greeting}\n\nThank you for submitting your idea {useCaseNumber}: {useCaseTitle}.\n\nDecision: {decision}\n\nWhat happens next\n{nextSteps}\n\nQuestions? Ask the Agentic Use Case Intake agent in Teams: "What\'s the status of {useCaseNumber}?"';
export const REVIEW_TEAMS = ['Platform', 'Security', 'Finance', 'Executive', 'Administration'].map(name => `Use Case Studio ${name} Owners`);

/** The app's own Power Apps link, used in emails and Teams alerts ("Open the case"). */
export function playUrl(environmentId: string | undefined, appId: string | undefined, tenantId?: string) {
  if (!environmentId || !appId) return '';
  return `https://apps.powerapps.com/play/e/${environmentId}/app/${appId}${tenantId ? `?tenantId=${tenantId}` : ''}`;
}

/**
 * Recommended settings for a new organization: every review on so the whole process can be seen, and test mode on so
 * every email and Teams alert goes to the installer, never to a requester, until they switch it off.
 * The First-run Setup flow then creates the review teams and assigns them, which marks setup finished.
 */
export function recommendedSettings(installer: string, appUrl: string): Record<string, string | number | boolean> {
  const recipient = installer.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) throw new Error('Your sign-in address could not be read, so test emails would have nowhere to go. Reopen the app and try again.');
  return {
    sams_name: 'Organization product settings', sams_code: 'default', sams_revision: 1,
    sams_securityenabled: true, sams_financeenabled: true,
    sams_testonly: true, sams_testrecipient: recipient, sams_completionemailenabled: true,
    sams_emailsubject: DECISION_EMAIL_SUBJECT, sams_emailbody: DECISION_EMAIL_BODY, sams_appurl: appUrl,
    ...Object.fromEntries(['platform', 'security', 'finance'].flatMap(domain => [
      [`sams_${domain}teamsenabled`, true], [`sams_${domain}destination`, V], [`sams_${domain}recipients`, recipient],
    ])),
  };
}

export interface SetupState {
  settings: boolean;
  teams: { platform: string; security: string; finance: string } | null;
  rates: boolean;
  connectors: number;
  agentLink: string;
}

export const teamsAssigned = (teams: SetupState['teams']) => !!teams && [teams.platform, teams.security, teams.finance].every(id => GUID.test(id));

export interface SetupItem { id: string; label: string; done: boolean; detail: string }

/** What is done and what is left after importing, in the order an administrator works through it. */
export function setupChecklist(state: SetupState): SetupItem[] {
  return [
    { id: 'settings', label: 'Recommended settings', done: state.settings, detail: state.settings ? 'Security and Finance reviews on; test mode sends every email and alert to you.' : 'Select Set up with recommended defaults.' },
    { id: 'teams', label: 'Review teams', done: teamsAssigned(state.teams), detail: teamsAssigned(state.teams) ? `Created with their roles and column access: ${REVIEW_TEAMS.join(', ')}. Add people to them in the Power Platform admin center (Environment › Settings › Teams).` : 'Created by setup (about 2 minutes).' },
    { id: 'rates', label: 'Finance defaults', done: state.rates, detail: state.rates ? 'Set in your organization currency. Review them under Finance defaults, including the monthly licensing costs.' : 'Created by setup.' },
    { id: 'catalog', label: 'Connector catalog', done: state.connectors > 0, detail: state.connectors > 0 ? `${state.connectors} connectors. Adjust their policies in Connector catalog.` : 'Starter catalog added by setup.' },
    { id: 'agent', label: 'Intake agent link', done: !!state.agentLink, detail: state.agentLink ? 'Submit an idea opens your published agent.' : 'Publish the agent in Copilot Studio, add it to Teams and Microsoft 365 Copilot, then paste its link below.' },
  ];
}

export function agentLinkProblem(value: string): string {
  const text = value.trim();
  if (!text) return 'Paste the agent link.';
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password) return 'Use the agent\'s HTTPS link.';
    return '';
  } catch { return 'That is not a link. Copy it from Copilot Studio › Channels, or from the agent in Teams or Microsoft 365 Copilot.'; }
}
