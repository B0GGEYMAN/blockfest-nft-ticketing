import { HttpError } from './errors.js';

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const UINT = /^(0|[1-9]\d{0,77})$/;
const MAX_UINT256 = 2n ** 256n - 1n;
export const MAX_VIP_ADDRESSES = 5_000;

const invalid = (message) => new HttpError(400, 'invalid_input', message);

export function address(value, field = 'address') {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw invalid(`${field} must be an Ethereum address`);
  return value.toLowerCase();
}

export function signature(value) {
  if (typeof value !== 'string' || !SIGNATURE.test(value)) throw invalid('signature must be a 65-byte hex string');
  return value;
}

/** On-chain ids stay decimal strings, because they can exceed Number.MAX_SAFE_INTEGER. */
export function id(value, field = 'id') {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !UINT.test(text) || BigInt(text) > MAX_UINT256) {
    throw invalid(`${field} must be a non-negative whole number`);
  }
  return text;
}

export function text(value, field, { min = 0, max }) {
  const trimmed = typeof value === 'string' ? value.trim() : value === undefined && min === 0 ? '' : null;
  if (trimmed === null || trimmed.length < min || trimmed.length > max) {
    throw invalid(`${field} must be ${min ? `${min}-${max}` : `at most ${max}`} characters`);
  }
  return trimmed;
}

export function metadata(body) {
  const image = text(body?.image, 'image', { max: 300 });
  if (image && !/^(ipfs|https):\/\/\S+$/.test(image)) throw invalid('image must be an ipfs:// or https:// address');
  return {
    name: text(body?.name, 'name', { min: 1, max: 100 }),
    description: text(body?.description, 'description', { max: 2_000 }),
    venue: text(body?.venue, 'venue', { max: 200 }),
    ...(image && { image }),
  };
}

export function addressList(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_VIP_ADDRESSES) {
    throw invalid(`addresses must be a list of 1-${MAX_VIP_ADDRESSES} addresses`);
  }
  return [...new Set(value.map((entry, i) => address(entry, `addresses[${i}]`)))];
}
