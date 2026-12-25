import assert from 'node:assert/strict';
import test from 'node:test';
import { wasMined } from '../src/confirmation.js';

const failing = (code) => ({ wait: async () => { throw Object.assign(new Error(code), { code }); } });

test('a mined transaction is confirmed', async () => {
  assert.equal(await wasMined({ wait: async () => ({ status: 1 }) }), true);
});

test('only a revert means that a submitted transaction failed', async () => {
  await assert.rejects(wasMined(failing('CALL_EXCEPTION')), { code: 'CALL_EXCEPTION' });
  // The transaction is already with the network, so losing contact says nothing about its fate.
  for (const code of ['TIMEOUT', 'SERVER_ERROR', 'NETWORK_ERROR', 'TRANSACTION_REPLACED']) {
    assert.equal(await wasMined(failing(code)), false, code);
  }
});
