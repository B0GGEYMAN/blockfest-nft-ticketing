// VIP list Merkle tree, verifiable by OpenZeppelin's MerkleProof (sorted pairs, lone nodes carried up).
// Hash functions are injected, so this file needs no crypto library:
//   hashLeaf(address) -> '0x…'   must equal BlockFestTickets.vipLeaf(eventId, address)
//   hashPair(left, right) -> '0x…'   keccak256 of the two 32-byte values joined

const joinSorted = (a, b, hashPair) => (BigInt(a) < BigInt(b) ? hashPair(a, b) : hashPair(b, a));

export function normaliseAddresses(addresses) {
  return [...new Set(addresses.map((address) => address.toLowerCase()))].sort();
}

export function buildVipTree(addresses, { hashLeaf, hashPair }) {
  const members = normaliseAddresses(addresses);
  if (members.length === 0) throw new RangeError('The VIP list needs at least one address');

  const layers = [members.map(hashLeaf)];
  while (layers.at(-1).length > 1) {
    const below = layers.at(-1);
    const above = [];
    for (let i = 0; i < below.length; i += 2) {
      above.push(i + 1 < below.length ? joinSorted(below[i], below[i + 1], hashPair) : below[i]);
    }
    layers.push(above);
  }

  return {
    root: layers.at(-1)[0],
    size: members.length,
    /** Proof for an address, or null if it is not on the list. */
    proofFor(address) {
      let index = members.indexOf(address.toLowerCase());
      if (index === -1) return null;
      const proof = [];
      for (const layer of layers.slice(0, -1)) {
        const sibling = layer[index ^ 1];
        if (sibling !== undefined) proof.push(sibling);
        index >>= 1;
      }
      return proof;
    },
  };
}

export function verifyVipProof(proof, root, leaf, hashPair) {
  return proof.reduce((node, sibling) => joinSorted(node, sibling, hashPair), leaf) === root;
}
