import assert from 'node:assert/strict';
import test from 'node:test';
import { placeTip } from '../src/v2/tipPlacement.ts';
import { connectorWork, connectorWorkNotice, endConnectorWork, startConnectorWork, waitForConnectorWork } from '../src/v2/connectorSync.ts';

const viewport = { width: 1000, height: 800 };

test('tooltips open under their anchor, flip above near the bottom and stay inside the viewport', () => {
  assert.deepEqual(placeTip({ left: 400, top: 100, width: 100, height: 20 }, { width: 200, height: 60 }, viewport), { left: 350, top: 128, above: false });
  const flipped = placeTip({ left: 400, top: 760, width: 100, height: 20 }, { width: 200, height: 60 }, viewport);
  assert.equal(flipped.above, true); assert.equal(flipped.top, 692);
  assert.equal(placeTip({ left: 0, top: 100, width: 20, height: 20 }, { width: 300, height: 60 }, viewport).left, 8, 'clamped at the left edge');
  assert.equal(placeTip({ left: 980, top: 100, width: 20, height: 20 }, { width: 300, height: 60 }, viewport).left, 692, 'clamped at the right edge');
});

test('completing a review waits for connector changes still confirming in the background', async () => {
  startConnectorWork('plan-1', 'case-1', 'plan');
  startConnectorWork('plan-2', 'case-2', 'decision');
  assert.equal(connectorWork('case-1').length, 1);
  assert.match(connectorWorkNotice(1, true), /few seconds.*completing this review waits/);
  setTimeout(() => endConnectorWork('plan-1', 'plan'), 30);
  assert.equal(await waitForConnectorWork('case-1', 2000, 10), 0);
  assert.equal(await waitForConnectorWork('case-2', 40, 10), 1, 'reports what is still running at the timeout');
  endConnectorWork('plan-2', 'decision');
  assert.equal(connectorWorkNotice(0, false), '');
});
