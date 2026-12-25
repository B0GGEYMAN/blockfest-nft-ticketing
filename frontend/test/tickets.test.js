import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError, explain } from '../src/lib/errors.js';
import { collectable, maxPrice, refundsClosed } from '../src/lib/tickets.js';

const SHOWN = 20_000_000_000_000_000n; // 0.02 ETH

test('a buyer never sends more than 3% over the price on the page', () => {
  assert.equal(maxPrice(SHOWN, SHOWN), 20_600_000_000_000_000n);
  assert.equal(maxPrice(20_300_000_000_000_000n, SHOWN), 20_600_000_000_000_000n, 'the 3% is not added a second time');
  assert.equal(maxPrice(20_600_000_000_000_000n, SHOWN), 20_600_000_000_000_000n);
  assert.equal(maxPrice(10n ** 16n, SHOWN), 10_300_000_000_000_000n, 'a lower price needs less');
  assert.equal(maxPrice(0n, 0n), 0n);
  // Above Number.MAX_SAFE_INTEGER, where floating point would lose wei.
  assert.equal(maxPrice(10n ** 20n + 1n, 10n ** 20n + 1n), 103n * 10n ** 18n + 1n);
});

test('a purchase stops if the price has left the page behind', () => {
  assert.throws(() => maxPrice(20_600_000_000_000_001n, SHOWN), (error) => error instanceof AppError && /0\.02061 ETH/.test(error.message));
});

test('a return that the contract refused says what the refund dropped to', () => {
  assert.match(explain({ revert: { name: 'RefundBelowMin', args: [6n * 10n ** 15n, 9n * 10n ** 15n] } }), /dropped to 0\.006 ETH.*not returned/);
});

test('an organiser can collect 3 days after the end, and never from a cancelled event', () => {
  const now = Math.floor(Date.now() / 1000);
  const THREE_DAYS = 3 * 86_400;
  assert.equal(collectable({ cancelled: false, endTime: now - THREE_DAYS - 60 }, 7n), 7n);
  assert.equal(collectable({ cancelled: false, endTime: now - THREE_DAYS + 60 }, 7n), 0n);
  assert.equal(collectable({ cancelled: true, endTime: now - THREE_DAYS - 60 }, 7n), 0n);
});

test('buyers are told when a ticket can no longer be returned', () => {
  const now = Math.floor(Date.now() / 1000);
  const TWO_DAYS = 2 * 86_400;
  assert.equal(refundsClosed({ startTime: now + TWO_DAYS + 60 }), false);
  assert.equal(refundsClosed({ startTime: now + TWO_DAYS - 60 }), true);
});
