import assert from 'node:assert/strict';
import test from 'node:test';
import { orderIdPrefixBounds } from './orderTrackingUuidRange.js';

test('builds valid inclusive UUID bounds for an 8-4 prefix', () => {
  const { lower, upper } = orderIdPrefixBounds('ce579737-723b');
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  assert.match(lower, uuidPattern);
  assert.match(upper, uuidPattern);
  assert.equal(lower, 'ce579737-723b-0000-0000-000000000000');
  assert.equal(upper, 'ce579737-723b-ffff-ffff-ffffffffffff');
  assert.ok(lower <= 'ce579737-723b-4823-b28f-51ed46b06f34');
  assert.ok('ce579737-723b-4823-b28f-51ed46b06f34' <= upper);
});
