import { config } from './config.js';
import { AppError } from './errors.js';

// The session outlives a reload in this tab's storage. Otherwise door staff would have to sign in again, which guests
// on the same network can block. Browsers can refuse access to storage; then only this variable holds the session.
const KEY = 'blockfest-session';
let session = null;
try {
  session = JSON.parse(sessionStorage.getItem(KEY));
} catch {
  // No storage, or something else in it: sign in again.
}

function keepSession(next) {
  session = next;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    // The variable is enough until the page is reloaded.
  }
}

/** Forget the signed-in wallet, for example after switching accounts. */
export const signOut = () => keepSession(null);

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
  if (response.ok && data) return data;
  if (response.status === 401) signOut();
  const error = new AppError(data?.error?.message ?? `The BlockFest server gave no usable answer (${response.status}).`);
  throw Object.assign(error, { status: response.status, code: data?.error?.code });
}

/** Request made on behalf of a wallet, signing in first if there is no current session for it. */
export async function signedRequest(signer, method, path, body) {
  const address = (await signer.getAddress()).toLowerCase();
  if (session?.address !== address || !(session.expiresAt > Date.now() / 1000 + 30)) {
    signOut();
    const { nonce, message } = await request('POST', '/api/auth/nonce', { body: { address } });
    const signature = await signer.signMessage(message);
    keepSession(await request('POST', '/api/auth/verify', { body: { address, nonce, signature } }));
  }
  return request(method, path, { body, token: session.token });
}
