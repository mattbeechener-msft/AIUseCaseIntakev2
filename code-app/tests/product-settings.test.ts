import test from 'node:test';
import assert from 'node:assert/strict';
import { deliveryAudienceHelp, deliveryEventLabel, modeDescriptions, recipientList, validateDecisionTemplate, visibleRoutingDomains } from '../src/v2/productModel.ts';
import { profileIcon } from '../src/v2/profileIcons.ts';
import { agentLinkProblem, playUrl, recommendedSettings, setupChecklist, teamsAssigned } from '../src/v2/setupModel.ts';
import { Audience, Sensitivity, Urgency } from '../src/domain.ts';

test('optional team notification sections follow all four mode combinations', () => {
  assert.deepEqual(visibleRoutingDomains({ security: false, finance: false }), ['platform']);
  assert.deepEqual(visibleRoutingDomains({ security: true, finance: false }), ['platform', 'security']);
  assert.deepEqual(visibleRoutingDomains({ security: false, finance: true }), ['platform', 'finance']);
  assert.deepEqual(visibleRoutingDomains({ security: true, finance: true }), ['platform', 'security', 'finance']);
});
test('mode descriptions explain On/Off behavior without revision or testing jargon', () => {
  for (const mode of [modeDescriptions.security, modeDescriptions.finance]) {
    assert.match(mode.on, /On: new assessments/); assert.match(mode.off, /Off: new assessments/);
    assert.doesNotMatch(`${mode.purpose} ${mode.on} ${mode.off}`, /\btest\b|\brevision\b/i);
  }
  assert.match(deliveryAudienceHelp.designated, /will not receive/);
  assert.match(deliveryAudienceHelp.configured, /Each notification/);
});
test('historic delivery checks have clear customer-facing labels without changing their evidence', () => {
  assert.equal(deliveryEventLabel('test'), 'Delivery check');
  assert.equal(deliveryEventLabel('delivery-check'), 'Delivery check');
  assert.equal(deliveryEventLabel('final-decision'), 'Final decision');
  assert.equal(deliveryEventLabel('decision-ready'), 'Final decision ready');
});
test('enabled decision emails require the outcome and the requester-facing next steps', () => {
  assert.doesNotThrow(() => validateDecisionTemplate('Decision for {useCaseNumber}', '{decision}\n{nextSteps}\n{statusLink}', true));
  assert.throws(() => validateDecisionTemplate('Decision', 'The assessment is complete.', true), /both/);
  assert.throws(() => validateDecisionTemplate('Decision', '{decision} {nextSteps} {internalNotes}', true), /Unsupported/);
  assert.doesNotThrow(() => validateDecisionTemplate('', '', false));
});
test('the shipped default decision email (with {greeting}) can be saved', () => {
  const body = '{greeting}\n\nThank you for submitting your idea {useCaseNumber}: {useCaseTitle}.\n\nDecision: {decision}\n\nWhat happens next\n{nextSteps}\n\nQuestions? Ask the Agentic Use Case Intake agent in Teams: "What\'s the status of {useCaseNumber}?"';
  assert.doesNotThrow(() => validateDecisionTemplate('Decision on your idea {useCaseNumber}: {decision}', body, true));
});
test('individual recipient validation preserves explicit bounded destinations', () => {
  assert.deepEqual(recipientList('person@example.com; PERSON@example.com,other@example.com'), ['person@example.com', 'other@example.com']);
  assert.throws(() => recipientList('not-an-email'), /valid individual/);
  assert.throws(() => recipientList(Array.from({ length: 21 }, (_, i) => `person${i}@example.com`).join(';')), /at most 20/);
});
test('audience, sensitivity and urgency options have distinct meaningful icons', () => {
  assert.equal(profileIcon('audience', Audience.Internal), 'people');
  assert.equal(profileIcon('audience', Audience.External), 'globe');
  assert.equal(profileIcon('sensitivity', Sensitivity.Regulated), 'lock');
  assert.equal(profileIcon('sensitivity', Sensitivity.Financial), 'cash');
  assert.equal(profileIcon('urgency', Urgency.AsSoonAsPossible), 'flag');
  assert.equal(profileIcon('urgency', Urgency.Within6Months), 'calendar');
  assert.equal(profileIcon('sensitivity', null), 'help');
  assert.equal(profileIcon('audience', 999), 'help');
});

test('first-run setup turns every review on in test mode, so only the installer gets messages', () => {
  const settings = recommendedSettings(' Admin@Contoso.com ', 'https://apps.powerapps.com/play/e/env/app/app');
  assert.equal(settings.sams_testonly, true);
  assert.equal(settings.sams_testrecipient, 'admin@contoso.com');
  assert.equal(settings.sams_securityenabled, true); assert.equal(settings.sams_financeenabled, true);
  for (const domain of ['platform', 'security', 'finance']) assert.equal(settings[`sams_${domain}recipients`], 'admin@contoso.com');
  assert.doesNotThrow(() => validateDecisionTemplate(String(settings.sams_emailsubject), String(settings.sams_emailbody), true));
  assert.ok(!('sams_PlatformTeamId@odata.bind' in settings), 'the setup flow assigns the teams');
  assert.throws(() => recommendedSettings('', ''), /sign-in address/);
  assert.equal(playUrl('env', 'app', 'tenant'), 'https://apps.powerapps.com/play/e/env/app/app?tenantId=tenant');
  assert.equal(playUrl(undefined, 'app'), '');
});

test('the setup checklist shows what is left after importing, ending with the agent link', () => {
  const id = '00000000-0000-0000-0000-000000000001';
  const fresh = setupChecklist({ settings: false, teams: null, rates: false, connectors: 0, agentLink: '' });
  assert.deepEqual(fresh.map(item => item.id), ['settings', 'teams', 'rates', 'catalog', 'agent']);
  assert.ok(fresh.every(item => !item.done));
  const done = setupChecklist({ settings: true, teams: { platform: id, security: id, finance: id }, rates: true, connectors: 55, agentLink: '' });
  assert.deepEqual(done.filter(item => !item.done).map(item => item.id), ['agent']);
  assert.match(done[3].detail, /55 connectors/);
  assert.equal(teamsAssigned({ platform: id, security: '', finance: id }), false);
  assert.equal(agentLinkProblem('https://m365.cloud.microsoft/chat/?titleId=T_x'), '');
  assert.match(agentLinkProblem('teams agent'), /not a link/);
  assert.match(agentLinkProblem('http://example.com'), /HTTPS/);
});