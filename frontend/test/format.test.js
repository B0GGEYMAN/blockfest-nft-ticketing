import assert from 'node:assert/strict';
import test from 'node:test';
import { formatDateTime, formatDay, formatEth, formatPayout, parseEth } from '../src/lib/format.js';

test('dates no calendar can show do not crash the page', () => {
  // The contract accepts any uint64 start time, and one such event would take down the whole list.
  for (const seconds of [2 ** 64, 8.64e12 + 1]) {
    assert.equal(formatDateTime(seconds), 'far in the future');
    assert.equal(formatDay(seconds), 'far in the future');
  }
  // The wording depends on the locale, so only check that real dates are told apart.
  assert.notEqual(formatDateTime(8.64e12), 'far in the future');
  assert.notEqual(formatDateTime(1_800_000_000), formatDateTime(1_800_086_400));
});

test('ETH amounts keep every wei, round prices up and payouts down', () => {
  assert.equal(parseEth('0.000000000000000001'), 1n);
  assert.equal(parseEth(' 123456789.123456789012345678 '), 123456789123456789012345678n);
  for (const bad of ['', '-1', '1e3', '.5', '1.', '1,5', '0.0000000000000000001']) assert.equal(parseEth(bad), null, bad);
  assert.equal(formatEth(1n), '0.00001 ETH');
  assert.equal(formatPayout(19_999_999_999_999n), '0.00001 ETH');
  assert.equal(formatPayout(1n), '0 ETH');
});
