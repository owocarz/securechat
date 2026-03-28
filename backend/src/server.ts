import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import websocketPlugin from '@fastify/websocket';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { authRoutes } from './routes/auth.js';
import { keysRoutes } from './routes/keys.js';
import { messagesRoutes } from './routes/messages.js';
import { signalingRoutes } from './routes/signaling.js';
import { usersRoutes } from './routes/users.js';
import { wsHandler } from './websocket/handler.js';
import { db } from './db/index.js';

const app = Fastify({
  logger: {
    level: 'info',
    // Nigdy nie logujemy treści wiadomości (tylko metadane)
    serializers: {
      req(req) {
        return { method: req.method, url: req.url, remoteAddress: req.ip };
      },
    },
  },
  trustProxy: true,
});

// CORS — tylko zaufane originy
await app.register(cors, {
  origin: process.env['ALLOWED_ORIGINS']?.split(',') ?? ['http://localhost:5173'],
  credentials: true,
});

// Rate limiting — ochrona przed brute-force
await app.register(rateLimit, {
  max: 100,
  timeWindow: '1 minute',
  errorResponseBuilder: () => ({ error: 'Too Many Requests', statusCode: 429 }),
});

// JWT (RS256 — asymetryczny, bezpieczniejszy niż HS256)
await app.register(jwt, {
  secret: {
    private: process.env['JWT_PRIVATE_KEY']!.replace(/\\n/g, '\n'),
    public: process.env['JWT_PUBLIC_KEY']!.replace(/\\n/g, '\n'),
  },
  sign: { algorithm: 'RS256', expiresIn: '7d' },
  verify: { algorithms: ['RS256'] },
});

// WebSocket
await app.register(websocketPlugin);

// Routes
await app.register(authRoutes, { prefix: '/api/auth' });
await app.register(keysRoutes, { prefix: '/api/keys' });
await app.register(messagesRoutes, { prefix: '/api/messages' });
await app.register(signalingRoutes, { prefix: '/api/signal' });
await app.register(usersRoutes, { prefix: '/api/users' });

// WebSocket endpoint
await app.register(wsHandler, { prefix: '/ws' });

// Healthcheck
app.get('/health', async () => ({ status: 'ok', ts: Date.now() }));

// Start
const port = Number(process.env['PORT'] ?? 3000);
const host = process.env['HOST'] ?? '0.0.0.0';

try {
  // Run DB migrations before starting
  await migrate(db, { migrationsFolder: './dist/db/migrations' });
  await app.listen({ port, host });
  console.log(`SecureChat backend running on ${host}:${port}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

export default app;
