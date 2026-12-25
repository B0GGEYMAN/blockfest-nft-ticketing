import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { decodeDoorCode, encodeDoorCode } from '../../shared/checkin.js';
import { buildVipTree, verifyVipProof } from '../../shared/merkle.js';

const code = {
  eventId: '3',
  tokenId: '123456789012345678901234567890',
  holder: `0x${'aB'.repeat(20)}`,
  nonce: `0x${'12'.repeat(32)}`,
  expiresAt: 2_000_000_000,
  signature: `0x${'cd'.repeat(65)}`,
};

test('door codes survive a round trip', () => {
  assert.deepEqual(decodeDoorCode(`  ${encodeDoorCode(code)}\n`), code);
});

test('malformed door codes are rejected', () => {
  const good = encodeDoorCode(code);
  for (const bad of [undefined, 42, '', 'https://example.com', good.replace('BF1', 'BF2'), `${good}.x`, good.slice(0, -1), good.replace('.3.', '.03.'), good.replace('.3.', '.-3.'), 'x'.repeat(10_000)]) {
    assert.equal(decodeDoorCode(bad), null, String(bad).slice(0, 40));
  }
  assert.throws(() => encodeDoorCode({ ...code, nonce: '0x12' }), /nonce/);
});

const sha = (text) => `0x${createHash('sha256').update(text).digest('hex')}`;
const hashes = { hashLeaf: (address) => sha(`leaf${address}`), hashPair: (a, b) => sha(a + b) };
const wallet = (i) => `0x${i.toString(16).padStart(40, '0')}`;

test('every member of a VIP list of any size gets a valid proof', () => {
  for (let size = 1; size <= 17; size++) {
    const members = Array.from({ length: size }, (_, i) => wallet(i + 1));
    const tree = buildVipTree(members, hashes);
    for (const member of members) {
      assert.ok(verifyVipProof(tree.proofFor(member), tree.root, hashes.hashLeaf(member), hashes.hashPair), `${size}:${member}`);
    }
    assert.equal(tree.proofFor(wallet(999)), null);
    if (size > 1) assert.ok(!verifyVipProof(tree.proofFor(members[0]), tree.root, hashes.hashLeaf(wallet(999)), hashes.hashPair));
  }
});

test('the VIP root ignores order, case and duplicates', () => {
  const [a, b, c] = [`0x${'ab'.repeat(20)}`, wallet(2), wallet(3)];
  const root = buildVipTree([a, b, c], hashes).root;
  assert.equal(buildVipTree([c, a.toUpperCase().replace('0X', '0x'), b, a], hashes).root, root);
  assert.throws(() => buildVipTree([], hashes), RangeError);
});
