import assert from 'node:assert/strict';
import test from 'node:test';
import { AppError } from '../src/lib/errors.js';
import { minedReceipt } from '../src/lib/receipt.js';

const failing = (details) => ({ wait: async () => { throw Object.assign(new Error('from ethers'), details); } });
const receipt = { status: 1, logs: [] };

test('a transaction sped up in the wallet still counts', async () => {
  assert.equal(await minedReceipt({ wait: async () => receipt }), receipt);
  assert.equal(await minedReceipt(failing({ code: 'TRANSACTION_REPLACED', cancelled: false, receipt })), receipt);
});

test('a transaction cancelled in the wallet says that nothing happened', async () => {
  await assert.rejects(minedReceipt(failing({ code: 'TRANSACTION_REPLACED', cancelled: true, receipt })), (error) => error instanceof AppError && /did not go through/.test(error.message));
});

test('losing the network after sending does not read as a failure', async () => {
  await assert.rejects(minedReceipt(failing({ code: 'SERVER_ERROR' })), (error) => error instanceof AppError && /was sent/.test(error.message));
});

test('a revert stays an error, sped up or not', async () => {
  await assert.rejects(minedReceipt(failing({ code: 'CALL_EXCEPTION' })), { code: 'CALL_EXCEPTION' });
  await assert.rejects(minedReceipt(failing({ code: 'TRANSACTION_REPLACED', cancelled: false, receipt: { status: 0, logs: [] } })), { code: 'TRANSACTION_REPLACED' });
});
