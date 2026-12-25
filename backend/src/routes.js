import { HttpError } from './errors.js';

/**
 * Every endpoint as data: method, path, whether it needs a session, and a plain handler from
 * { params, body, session } to a JSON value. Kept free of Express so tests can call handlers directly.
 */
export function createRoutes({ auth, checkIn, events, relayAddress }) {
  return [
    { method: 'get', path: '/api/health', handle: async () => ({ ok: true, relayAddress }) },

    { method: 'post', path: '/api/auth/nonce', handle: ({ body }) => auth.requestNonce(body) },
    { method: 'post', path: '/api/auth/verify', handle: ({ body }) => auth.verify(body) },

    { method: 'get', path: '/api/events', handle: () => events.list() },
    { method: 'get', path: '/api/events/:id', handle: ({ params }) => events.get(params.id) },
    { method: 'post', path: '/api/events/:id/sync', session: true, handle: ({ params, session }) => events.sync(params.id, session) },
    { method: 'put', path: '/api/events/:id/vip-list', session: true, handle: ({ params, body, session }) => events.putVipList(params.id, body, session) },
    { method: 'get', path: '/api/events/:id/vip-proof', session: true, handle: ({ params, session }) => events.vipProof(params.id, session) },
    { method: 'post', path: '/api/metadata', session: true, handle: ({ body, session }) => events.pinMetadata(body, session) },

    { method: 'post', path: '/api/checkin/challenge', handle: ({ body }) => checkIn.challenge(body) },
    { method: 'post', path: '/api/checkin/verify', session: true, handle: ({ body, session }) => checkIn.verify(body, session) },
  ];
}

/** The session of an Authorization header, or null. */
export const readSession = (authorization, sessions) => sessions.read(/^Bearer (\S+)$/.exec(authorization ?? '')?.[1]);

/** Resolve the session for a route, or fail with 401 if it needs one. */
export function requireSession(route, authorization, sessions) {
  if (!route.session) return null;
  const session = readSession(authorization, sessions);
  if (!session) throw new HttpError(401, 'sign_in_required', 'Sign in with your wallet first.');
  return session;
}

/** Turn any thrown value into { status, body }, hiding details of unexpected errors. */
export function toErrorResponse(error, log) {
  if (error instanceof HttpError) {
    return { status: error.status, body: { error: { code: error.code, message: error.message } } };
  }
  if (error?.type === 'entity.parse.failed' || error?.type === 'entity.too.large') {
    return { status: error.status, body: { error: { code: 'invalid_body', message: 'The request body is not valid JSON or is too large.' } } };
  }
  // Express and its body parser mark other unreadable requests, such as a badly encoded path, with a 4xx status.
  if (error?.status >= 400 && error.status < 500) {
    return { status: error.status, body: { error: { code: 'invalid_request', message: 'The server could not read this request.' } } };
  }
  log.error('unexpected error', { error: error?.shortMessage ?? error?.message ?? String(error) });
  return { status: 500, body: { error: { code: 'internal', message: 'Something went wrong on the server. Try again.' } } };
}
