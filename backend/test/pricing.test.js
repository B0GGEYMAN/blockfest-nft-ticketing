import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { refundBps, ticketPrice } from '../../shared/pricing.js';

const vectors = JSON.parse(readFileSync(new URL('../../contracts/test/vectors/pricing-vectors.json', import.meta.url)));

test('prices match the vectors shared with the Foundry tests', () => {
  assert.equal(vectors.prices.length, vectors.priceCount);
  for (const { note, price, ...input } of vectors.prices) {
    const args = Object.fromEntries(Object.entries(input).map(([key, value]) => [key, BigInt(value)]));
    assert.equal(ticketPrice(args), BigInt(price), note);
  }
});

test('refund schedule matches the shared vectors', () => {
  assert.equal(vectors.refunds.length, vectors.refundCount);
  for (const { at, bps } of vectors.refunds) {
    assert.equal(refundBps(BigInt(vectors.refundStartTime), BigInt(at)), BigInt(bps), `at ${at}`);
  }
});

test('price never falls as seats sell or as the event nears', () => {
  const input = { base: 10n ** 17n, floor: 0n, cap: 10n ** 18n, supply: 37n };
  for (let sold = 1n; sold <= 37n; sold++) {
    assert.ok(ticketPrice({ ...input, sold, timeLeft: 9_999n }) >= ticketPrice({ ...input, sold: sold - 1n, timeLeft: 9_999n }));
  }
  for (let day = 40n; day > 0n; day--) {
    assert.ok(ticketPrice({ ...input, sold: 5n, timeLeft: (day - 1n) * 86_400n }) >= ticketPrice({ ...input, sold: 5n, timeLeft: day * 86_400n }));
  }
});

test('impossible inputs are rejected', () => {
  const input = { base: 1n, floor: 0n, cap: 1n, sold: 0n, supply: 1n, timeLeft: 0n };
  assert.throws(() => ticketPrice({ ...input, supply: 0n }), RangeError);
  assert.throws(() => ticketPrice({ ...input, sold: 2n }), RangeError);
  assert.throws(() => ticketPrice({ ...input, timeLeft: -1n }), RangeError);
});
