import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BLOCKFEST_ABI } from '../../shared/abi.js';

// Compares shared/abi.js with the Solidity source, so a changed signature fails here and not in a wallet.
const source = readFileSync(new URL('../../contracts/src/BlockFestTickets.sol', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');

const structs = Object.fromEntries(
  [...source.matchAll(/struct (\w+) \{([^}]*)\}/g)].map(([, name, body]) => [name, body.split(';').map((f) => f.trim()).filter(Boolean)]),
);

const canonical = (declaration) => {
  const words = declaration.trim().split(/\s+/);
  const type = words[0];
  const indexed = words.includes('indexed') ? ' indexed' : '';
  const name = words.length > 1 && !['memory', 'calldata', 'indexed'].includes(words.at(-1)) ? ` ${words.at(-1)}` : '';
  const abiType = structs[type] ? `tuple(${structs[type].map(canonical).join(', ')})` : type === 'Tier' ? 'uint8' : type;
  return `${abiType}${indexed}${name}`;
};
const params = (list) => list.split(',').filter((p) => p.trim()).map(canonical).join(', ');

const declared = new Set();
for (const [, name, inputs, modifiers, outputs] of source.matchAll(/function (\w+)\(([^)]*)\)\s*([^{;]*?)(?:returns \(([^)]*)\))?\s*\{/g)) {
  if (!/\b(external|public)\b/.test(modifiers)) continue;
  const mutability = /\b(view|pure|payable)\b/.exec(modifiers)?.[1];
  declared.add(`function ${name}(${params(inputs)})${mutability ? ` ${mutability}` : ''}${outputs ? ` returns (${params(outputs)})` : ''}`);
}
for (const [, kind, name, inputs] of source.matchAll(/\b(event|error) (\w+)\(([^)]*)\);/g)) declared.add(`${kind} ${name}(${params(inputs)})`);
for (const [, type, name] of source.matchAll(/^    (\w+) public (?:constant )?(\w+)/gm)) declared.add(`function ${name}() view returns (${type})`);
declared.add('function credits(address account) view returns (uint256)');
declared.add('function purchases(uint256 eventId, address buyer) view returns (uint256)');
declared.add('function keptShares(uint256 eventId, address account) view returns (uint256)');
declared.add('function isScanner(uint256 eventId, address account) view returns (bool)');

const inherited = /^(function (hasRole|grantRole|paused|ownerOf|balanceOf|tokenOfOwnerByIndex)|error (EnforcedPause|AccessControlUnauthorizedAccount|ERC721NonexistentToken))\(/;
const normalise = (entry) => entry.replace('withdraw(address payable to)', 'withdraw(address to)');

test('the ABI matches the contract source', () => {
  const fromSource = [...declared].map(normalise).sort();
  const fromAbi = BLOCKFEST_ABI.filter((entry) => !inherited.test(entry)).sort();
  assert.ok(fromSource.length > 60, 'the source parser found too little');
  assert.deepEqual(fromAbi, fromSource);
});

test('no method hides one of the ethers Contract members', () => {
  const reserved = ['getEvent', 'getFunction', 'getAddress', 'getDeployedCode', 'connect', 'attach', 'on', 'once', 'off', 'emit', 'target', 'runner', 'filters', 'interface', 'fallback', 'queryFilter'];
  for (const entry of BLOCKFEST_ABI) {
    const name = /^function (\w+)/.exec(entry)?.[1];
    assert.ok(!reserved.includes(name), `${name} clashes with ethers`);
  }
});
