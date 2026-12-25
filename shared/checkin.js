// The door code: what the holder's wallet signs, and how it is packed into a QR code.

export const CHECK_IN_TYPES = {
  CheckIn: [
    { name: 'eventId', type: 'uint256' },
    { name: 'tokenId', type: 'uint256' },
    { name: 'holder', type: 'address' },
    { name: 'nonce', type: 'bytes32' },
    { name: 'expiresAt', type: 'uint256' },
  ],
};

/** EIP-712 domain. Chain and contract are included so a code cannot be replayed on another deployment. */
export const checkInDomain = (chainId, verifyingContract) => ({
  name: 'BlockFest Check-in',
  version: '1',
  chainId,
  verifyingContract,
});

const PREFIX = 'BF1';
const FIELDS = [
  ['eventId', /^(0|[1-9]\d{0,77})$/],
  ['tokenId', /^(0|[1-9]\d{0,77})$/],
  ['holder', /^0x[0-9a-f]{40}$/i],
  ['nonce', /^0x[0-9a-f]{64}$/i],
  ['expiresAt', /^[1-9]\d{0,14}$/],
  ['signature', /^0x[0-9a-f]{130}$/i],
];

/** Pack a signed message as `BF1.eventId.tokenId.holder.nonce.expiresAt.signature`. */
export function encodeDoorCode(code) {
  const parts = FIELDS.map(([field, pattern]) => {
    const value = String(code[field]);
    if (!pattern.test(value)) throw new TypeError(`Invalid ${field} in door code`);
    return value;
  });
  return [PREFIX, ...parts].join('.');
}

/** Unpack a scanned code. Returns null for anything that is not a well-formed BlockFest code. */
export function decodeDoorCode(text) {
  if (typeof text !== 'string' || text.length > 600) return null;
  const [prefix, ...parts] = text.trim().split('.');
  if (prefix !== PREFIX || parts.length !== FIELDS.length) return null;
  const code = {};
  for (const [i, [field, pattern]] of FIELDS.entries()) {
    if (!pattern.test(parts[i])) return null;
    code[field] = parts[i];
  }
  return { ...code, expiresAt: Number(code.expiresAt) };
}
