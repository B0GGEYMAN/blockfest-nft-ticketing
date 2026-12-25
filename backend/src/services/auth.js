import { HttpError } from '../errors.js';
import * as valid from '../validation.js';

const NONCE_TTL = 5 * 60;

/** Sign in with Ethereum (EIP-4361): the server writes the message, the wallet signs it once. */
export function createAuthService({ store, chain, sessions, randomHex, now, origin, chainId }) {
  const iso = (seconds) => new Date(seconds * 1000).toISOString();

  return {
    async requestNonce(body) {
      const address = valid.address(body?.address);
      const nonce = randomHex(16);
      const issuedAt = now();
      const message = [
        `${new URL(origin).host} wants you to sign in with your Ethereum account:`,
        chain.checksumAddress(address),
        '',
        'Sign in to BlockFest. This does not send a transaction or cost gas.',
        '',
        `URI: ${origin}`,
        'Version: 1',
        `Chain ID: ${chainId}`,
        `Nonce: ${nonce}`,
        `Issued At: ${iso(issuedAt)}`,
        `Expiration Time: ${iso(issuedAt + NONCE_TTL)}`,
      ].join('\n');
      await store.createOnce('signin', nonce, { address, message }, issuedAt + NONCE_TTL);
      return { nonce, message };
    },

    async verify(body) {
      const address = valid.address(body?.address);
      const signature = valid.signature(body?.signature);
      if (typeof body?.nonce !== 'string' || !/^[0-9a-f]{32}$/.test(body.nonce)) {
        throw new HttpError(400, 'invalid_input', 'nonce is missing or malformed');
      }
      const request = await store.take('signin', body.nonce);
      if (request?.address !== address || chain.recoverMessageSigner(request.message, signature) !== address) {
        throw new HttpError(401, 'sign_in_failed', 'Sign-in failed or expired. Request a new message and sign again.');
      }
      return { address, ...sessions.issue(address) };
    },
  };
}
