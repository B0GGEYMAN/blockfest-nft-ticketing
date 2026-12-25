import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { createRoutes, readSession, requireSession, toErrorResponse } from './routes.js';

/** At most `limit` requests a minute per IP address, or per whatever `options.keyGenerator` returns. */
const limiter = (limit, options) =>
  rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'Too many requests. Wait a minute and try again.' } },
    ...options,
  });

export function createApp({ services, sessions, corsOrigins, trustProxy, log }) {
  const app = express();
  app.set('trust proxy', trustProxy);
  app.use(helmet());
  app.use(cors({ origin: corsOrigins, methods: ['GET', 'POST', 'PUT'], allowedHeaders: ['content-type', 'authorization'] }));
  // Guests on the venue's Wi-Fi share an IP address with the door staff. Signed-in scanning is therefore
  // counted by wallet, so that nobody else can use up its requests.
  const scanner = (request) => request.path === '/api/checkin/verify' && readSession(request.get('authorization'), sessions)?.address;
  app.use(limiter(240, { keyGenerator: (request) => scanner(request) || request.ip }));
  app.use('/api/auth', limiter(20));
  app.use('/api/metadata', limiter(10));
  // Large enough for the 5,000-address VIP list.
  app.use(express.json({ limit: '300kb' }));

  for (const route of createRoutes(services)) {
    app[route.method](route.path, async (request, response, next) => {
      try {
        const session = requireSession(route, request.get('authorization'), sessions);
        response.json(await route.handle({ params: request.params, body: request.body, session }));
      } catch (error) {
        next(error);
      }
    });
  }

  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'not_found', message: 'No such endpoint.' } });
  });
  // Express recognises error handlers by their four parameters.
  app.use((error, _request, response, _next) => {
    const { status, body } = toErrorResponse(error, log);
    response.status(status).json(body);
  });
  return app;
}
