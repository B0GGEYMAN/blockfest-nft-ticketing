import { config } from './config.js';
import { AppError } from './errors.js';

let session = null;

/** Forget the signed-in wallet, for example after switching accounts. */
export const signOut = () => {
  session = null;
};

export async function request(method, path, { body, token, timeout = 60_000 } = {}) {
  if (!config.apiUrl) throw new AppError('This needs the BlockFest server. Set VITE_API_URL and rebuild the app.');
  let response;
  try {
    response = await fetch(config.apiUrl + path, {
      method,
      headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new AppError('The BlockFest server did not answer. Check your connection and try again.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) signOut();
    throw new AppError(data?.error?.message ?? `The BlockFest server answered with an error (${response.status}).`);
  }
  return data;
}

/** Request made on behalf of a wallet, signing in first if there is no current session for it. */
export async function signedRequest(signer, method, path, body) {
  const address = (await signer.getAddress()).toLowerCase();
  if (session?.address !== address || session.expiresAt < Date.now() / 1000 + 30) {
    const { nonce, message } = await request('POST', '/api/auth/nonce', { body: { address } });
    const signature = await signer.signMessage(message);
    session = await request('POST', '/api/auth/verify', { body: { address, nonce, signature } });
  }
  return request(method, path, { body, token: session.token });
}
