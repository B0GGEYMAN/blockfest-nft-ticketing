import { createHmac, timingSafeEqual } from 'node:crypto';

/** Stateless bearer tokens: base64url(JSON) + "." + HMAC-SHA256. */
export function createSessions({ secret, now, ttlSeconds = 2 * 60 * 60 }) {
  const sign = (body) => createHmac('sha256', secret).update(body).digest();

  return {
    issue(address) {
      const expiresAt = now() + ttlSeconds;
      const body = Buffer.from(JSON.stringify({ address, expiresAt })).toString('base64url');
      return { token: `${body}.${sign(body).toString('base64url')}`, expiresAt };
    },
    /** Returns { address, expiresAt }, or null for a missing, forged or expired token. */
    read(token) {
      const [body, mac, extra] = String(token ?? '').split('.');
      if (!body || !mac || extra !== undefined) return null;
      const given = Buffer.from(mac, 'base64url');
      const expected = sign(body);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      const session = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return session.expiresAt > now() ? session : null;
    },
  };
}
