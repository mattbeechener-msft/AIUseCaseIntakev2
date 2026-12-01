import assert from 'node:assert/strict';
import test from 'node:test';
import { MS_COLORS } from '../src/domain.ts';
import { DEMO_COHORT, inDataset, isDemo } from '../src/v2/demoScope.ts';
import { reviewPresentation } from '../src/v2/securityAppearance.ts';
const B = 726410000;

test('Programme membership uses metadata, never a presentation title prefix', () => {
  assert.equal(isDemo(DEMO_COHORT), true);
  assert.equal(isDemo('[Demo] Permit assistant'), false);
  assert.equal(inDataset(null, 'demo'), false);
  assert.equal(inDataset(null, 'all'), true);
});
test('Approved security reviews reuse the inbox approved-green token', () => {
  assert.equal(reviewPresentation(B + 5).color, MS_COLORS.green);
});
test('Rejected and blocked reviews reuse the inbox red token with explicit labels', () => {
  assert.equal(reviewPresentation(B + 7).color, MS_COLORS.red);
  assert.equal(reviewPresentation(B + 1, true).color, MS_COLORS.red);
  assert.match(reviewPresentation(B + 1, true).label, /Blocked/);
});
test('Conditional approval stays amber rather than implying unconditional approval', () => {
  assert.equal(reviewPresentation(B + 6).color, MS_COLORS.yellow);
  assert.equal(reviewPresentation(B + 6).label, 'Approved with conditions');
});
test('Pending and unknown states never look approved', () => {
  assert.equal(reviewPresentation(B + 1).color, MS_COLORS.blue);
  assert.equal(reviewPresentation(null).color, MS_COLORS.grey);
  assert.equal(reviewPresentation(null).label, 'Not assessed');
  assert.equal(reviewPresentation(999).color, MS_COLORS.grey);
  assert.equal(reviewPresentation(999).label, 'Unknown review state');
});
