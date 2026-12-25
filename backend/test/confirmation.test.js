import assert from 'node:assert/strict';
import test from 'node:test';
import { broadcast, wasMined } from '../src/confirmation.js';

const quick = { waitMs: 60, pollMs: 5 };
const down = () => Promise.reject(Object.assign(new Error('node is down'), { code: 'SERVER_ERROR' }));
/** Answers with each of `answers` in turn, then keeps repeating the last one. */
const node = (...answers) => () => (answers.length > 1 ? answers.shift() : answers[0])();

test('a mined transaction is confirmed, also after failed requests', async () => {
  const mined = async () => ({ status: 1 });
  assert.equal(await wasMined(mined, quick), true);
  assert.equal(await wasMined(node(down, async () => null, down, mined), quick), true);
});

test('a transaction that is not seen in time is neither confirmed nor failed', async () => {
  assert.equal(await wasMined(async () => null, quick), false);
  const started = Date.now();
  assert.equal(await wasMined(down, quick), false);
  assert.ok(Date.now() - started >= 40, 'one failed request must not end the wait');
});

test('a revert is a failure', async () => {
  await assert.rejects(wasMined(node(async () => null, async () => ({ status: 0 })), quick), /reverted/);
});

test('only a refusal by the node means that a transaction was not sent', async () => {
  const logged = [];
  const log = { error: (message) => logged.push(message) };
  const failWith = (code) => broadcast(() => Promise.reject(Object.assign(new Error(code), { code })), log);
  for (const code of ['INSUFFICIENT_FUNDS', 'NONCE_EXPIRED', 'REPLACEMENT_UNDERPRICED']) await assert.rejects(failWith(code), { code });
  assert.equal(logged.length, 0);
  for (const code of ['TIMEOUT', 'SERVER_ERROR', 'UNKNOWN_ERROR']) await failWith(code);
  assert.equal(logged.length, 3, 'an unclear outcome is logged');
});
