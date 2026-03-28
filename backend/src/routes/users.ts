/**
 * USERS ROUTES — Wyszukiwanie użytkowników i pobieranie info
 *
 * Endpointy:
 *   GET /api/users/search?q=username  — wyszukaj użytkownika po nazwie
 *   GET /api/users/:userId            — pobierz info o użytkowniku + device ID
 */

import type { FastifyPluginAsync } from 'fastify';
import { eq, like } from 'drizzle-orm';
import { db } from '../db/index.js';
import { users, devices } from '../db/schema.js';
import { requireAuth } from '../lib/auth.js';

export const usersRoutes: FastifyPluginAsync = async (fastify) => {
  // ── GET /search — wyszukaj użytkownika ─────────────────────
  fastify.get<{ Querystring: { q?: string } }>(
    '/search',
    { preHandler: requireAuth },
    async (request, reply) => {
      const q = (request.query.q ?? '').trim();
      if (q.length < 2) {
        return reply.status(400).send({ error: 'Query must be at least 2 characters' });
      }

      const selfId = (request.user as { id: string }).id;

      const results = await db
        .select({ id: users.id, username: users.username })
        .from(users)
        .where(like(users.username, `%${q}%`))
        .limit(20);

      // Nie zwracaj siebie
      return reply.send({ users: results.filter((u) => u.id !== selfId) });
    }
  );

  // ── GET /:userId — pobierz info o użytkowniku ──────────────
  fastify.get<{ Params: { userId: string } }>(
    '/:userId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { userId } = request.params;

      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true, username: true },
      });

      if (!user) {
        return reply.status(404).send({ error: 'User not found' });
      }

      // Pobierz pierwsze aktywne urządzenie użytkownika
      const device = await db.query.devices.findFirst({
        where: eq(devices.userId, userId),
        columns: { id: true },
      });

      if (!device) {
        return reply.status(404).send({ error: 'User has no registered device' });
      }

      return reply.send({
        id: user.id,
        username: user.username,
        deviceId: device.id,
      });
    }
  );
};
