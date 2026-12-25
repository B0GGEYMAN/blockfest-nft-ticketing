import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import { buildVipTree } from '../../shared/merkle.js';
import { checkInDomain, CHECK_IN_TYPES } from '../../shared/checkin.js';
import { BLOCKFEST_ABI } from '../../shared/abi.js';

// These tests need the real ethers package. Without it they are skipped, except in CI, where that is a failure.
const ethers = await import('ethers').catch((error) => {
  if (process.env.CI) throw error;
  return null;
});
const skip = ethers ? false : 'ethers is not installed';
const chain = ethers && (await import('../src/chain.js'));

test('VIP leaves, root and proofs match the vectors shared with the Foundry tests', { skip }, () => {
  const v = JSON.parse(readFileSync(new URL('../../contracts/test/vectors/vip-vectors.json', import.meta.url)));
  const hashLeaf = (address) => chain.vipLeaf(v.chainId, v.contract, v.eventId, address);
  const tree = buildVipTree(v.members, { hashLeaf, hashPair: chain.hashPair });
  assert.deepEqual(v.members.map(hashLeaf), v.leaves);
  assert.equal(tree.root, v.root);
  assert.deepEqual(tree.proofFor(v.members[0]), v.proofOfFirst);
  assert.deepEqual(tree.proofFor(v.members[2]), v.proofOfLast);
});

test('a door code signed by a real wallet recovers to that wallet only', { skip }, async () => {
  const wallet = ethers.Wallet.createRandom();
  const domain = checkInDomain(11_155_111, `0x${'11'.repeat(20)}`);
  const message = { eventId: '1', tokenId: '2', holder: wallet.address.toLowerCase(), nonce: `0x${'22'.repeat(32)}`, expiresAt: 2_000_000_000 };
  const signature = await wallet.signTypedData(domain, CHECK_IN_TYPES, message);
  assert.equal(chain.recoverCheckInSigner(domain, message, signature), message.holder);
  assert.notEqual(chain.recoverCheckInSigner({ ...domain, chainId: 1 }, message, signature), message.holder);
  assert.equal(chain.recoverCheckInSigner(domain, message, `0x${'ff'.repeat(65)}`), null);
});

test('ethers parses every ABI entry', { skip }, () => {
  assert.equal(new ethers.Interface(BLOCKFEST_ABI).fragments.length, BLOCKFEST_ABI.length);
});

test('an RPC node that stops answering fails quickly', { skip, timeout: 10_000 }, async (t) => {
  const silent = createServer(() => {}).listen(0, '127.0.0.1');
  await once(silent, 'listening');
  t.after(() => {
    silent.closeAllConnections();
    silent.close();
  });
  const config = { rpcUrl: `http://127.0.0.1:${silent.address().port}`, chainId: 1, contractAddress: `0x${'11'.repeat(20)}`, scannerPrivateKey: `0x${'11'.repeat(32)}` };
  await assert.rejects(chain.createChain({ ...config, rpcTimeoutMs: 200 }), { code: 'TIMEOUT' });
});
