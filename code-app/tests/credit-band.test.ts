import assert from 'node:assert/strict';
import test from 'node:test';
import { CreditBand, creditBandFor } from '../src/domain.ts';

test('credit band follows the rubric thresholds for a known monthly forecast', () => {
  assert.equal(creditBandFor(0), CreditBand.Included);
  assert.equal(creditBandFor(750), CreditBand.Low);
  assert.equal(creditBandFor(24999), CreditBand.Low);
  assert.equal(creditBandFor(25000), CreditBand.Medium);
  assert.equal(creditBandFor(250000), CreditBand.Medium);
  assert.equal(creditBandFor(250001), CreditBand.High);
});
test('an unknown or invalid forecast has no derived band rather than a silent Included', () => {
  assert.equal(creditBandFor(null), null);
  assert.equal(creditBandFor(-1), null);
  assert.equal(creditBandFor(Number.NaN), null);
});
