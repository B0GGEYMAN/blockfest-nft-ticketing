import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { json } from 'node:stream/consumers';
import test from 'node:test';

// createChain with the real ethers package against a made-up JSON-RPC node. Skipped without ethers, except in CI.
const ethers = await import('ethers').catch((error) => {
  if (process.env.CI) throw error;
  return null;
});
const options = { skip: ethers ? false : 'ethers is not installed', timeout: 20_000 };

const word = (number) => `0x${number.toString(16).padStart(64, '0')}`;
const CONTRACT = `0x${'11'.repeat(20)}`;
const HOLDER = `0x${'22'.repeat(20)}`;
const LOST = Symbol('the node never replies');
const refuse = (code, message, data) => { throw Object.assign(new Error(message), { reply: { code, message, data } }); };

/** A chain on a node that accepts one check-in. `methods` replaces answers; `sent` collects raw transactions. */
async function start(t, methods = {}) {
  const sent = [];
  const receipt = (hash) => ({
    transactionHash: hash, transactionIndex: '0x0', blockHash: word(1), blockNumber: '0x1', from: HOLDER, to: CONTRACT, contractAddress: null,
    gasUsed: '0x1', cumulativeGasUsed: '0x1', effectiveGasPrice: '0x1', logs: [], logsBloom: `0x${'00'.repeat(256)}`, status: '0x1', type: '0x2',
  });
  const answers = {
    eth_getCode: () => '0x60',
    eth_call: () => word(3),
    eth_getTransactionCount: () => '0x0',
    eth_estimateGas: () => '0x5208',
    eth_gasPrice: () => '0x2',
    eth_maxPriorityFeePerGas: () => '0x1',
    eth_getBlockByNumber: () => ({
      number: '0x1', hash: word(1), parentHash: word(0), stateRoot: word(0), receiptsRoot: word(0), timestamp: '0x1', nonce: '0x0000000000000000',
      difficulty: '0x0', gasLimit: '0x1c9c380', gasUsed: '0x0', miner: HOLDER, extraData: '0x', baseFeePerGas: '0x1', transactions: [],
    }),
    eth_sendRawTransaction: (raw) => (sent.push(raw), word(9)),
    eth_getTransactionReceipt: (hash) => (sent.length ? receipt(hash) : null),
    ...Object.fromEntries(Object.entries(methods).map(([name, answer]) => [name, (...args) => answer(sent, ...args)])),
  };
  const reply = ({ id, method, params }) => {
    try {
      return { jsonrpc: '2.0', id, result: (answers[method] ?? (() => refuse(-32601, `the method ${method} does not exist`)))(...params) };
    } catch (error) {
      return { jsonrpc: '2.0', id, error: error.reply };
    }
  };
  const node = createServer(async (request, response) => {
    const body = await json(request);
    const replies = [body].flat().map(reply);
    if (replies.some(({ result }) => result === LOST)) return;
    response.setHeader('content-type', 'application/json').end(JSON.stringify(Array.isArray(body) ? replies : replies[0]));
  }).listen(0, '127.0.0.1');
  await once(node, 'listening');
  t.after(() => {
    node.closeAllConnections();
    node.close();
  });
  const { createChain } = await import('../src/chain.js');
  const chain = await createChain({
    rpcUrl: `http://127.0.0.1:${node.address().port}`, chainId: 31_337, contractAddress: CONTRACT,
    scannerPrivateKey: `0x${'33'.repeat(32)}`, rpcTimeoutMs: 500, log: { error() {} },
  });
  return { chain, sent };
}

test('a check-in whose reply is lost is still followed up by its hash', options, async (t) => {
  const { chain, sent } = await start(t, { eth_sendRawTransaction: (sent, raw) => (sent.push(raw), LOST) });
  const result = await chain.checkIn('7', HOLDER);
  assert.deepEqual(result, { hash: ethers.Transaction.from(sent[0]).hash, confirmed: true });
  assert.equal(sent.length, 1);
});

test('a check-in that the node refuses is a failure', options, async (t) => {
  const { chain } = await start(t, { eth_sendRawTransaction: () => refuse(-32000, 'insufficient funds for gas * price + value') });
  await assert.rejects(chain.checkIn('7', HOLDER), { code: 'INSUFFICIENT_FUNDS' });
});

test('a check-in that would revert is never sent', options, async (t) => {
  const { chain, sent } = await start(t, { eth_estimateGas: () => refuse(3, 'execution reverted', '0x') });
  await assert.rejects(chain.checkIn('7', HOLDER), { code: 'CALL_EXCEPTION' });
  assert.equal(sent.length, 0);
});
