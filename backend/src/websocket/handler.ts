/**
 * WEBSOCKET HANDLER — Real-time delivery
 *
 * Obsługuje:
 *   - Autentykację połączenia WS (JWT w query param)
 *   - Real-time dostarczanie wiadomości (push)
 *   - Sygnały WebRTC (call signaling)
 *   - Presence (online/offline status)
 *
 * Architektura multi-instance:
 *   Redis pub/sub jako message bus między instancjami serwera
 */

import type { FastifyPluginAsync } from 'fastify';
import type { WebSocket } from 'ws';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.js';
import { users } from '../db/schema.js';
import { getRedis } from '../lib/redis.js';

// Mapa połączonych klientów: userId → zestaw WebSocket
const connectedClients = new Map<string, Set<WebSocket>>();

export const wsHandler: FastifyPluginAsync = async (fastify) => {
  fastify.get('/connect', { websocket: true }, async (socket, request) => {
    let userId: string | null = null;

    try {
      // Autentykacja przez JWT w query param
      const token = (request.query as Record<string, string>)['token'];
      if (!token) {
        socket.close(4001, 'Unauthorized: missing token');
        return;
      }

      const payload = fastify.jwt.verify<{ id: string }>(token);
      userId = payload.id;

      // Weryfikuj istnienie użytkownika
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true },
      });

      if (!user) {
        socket.close(4001, 'Unauthorized: user not found');
        return;
      }

      // Rejestruj połączenie
      if (!connectedClients.has(userId)) {
        connectedClients.set(userId, new Set());
      }
      connectedClients.get(userId)!.add(socket);

      // Subskrybuj Redis pub/sub dla tego użytkownika
      const subscriber = getRedis().duplicate();
      await subscriber.subscribe(`msg:${userId}`, `signal:${userId}`, `typing:${userId}`);

      subscriber.on('message', (channel, data) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify({ channel: channel.split(':')[0], data: JSON.parse(data) }));
        }
      });

      // Broadcast presence: online
      const pub = getRedis();
      await pub.publish(`presence:${userId}`, JSON.stringify({ online: true, ts: Date.now() }));

      fastify.log.info({ userId }, 'WebSocket connected');

      // Obsługa wiadomości od klienta
      socket.on('message', async (raw: Buffer | string) => {
        try {
          const msg = JSON.parse(raw.toString()) as {
            type: string;
            payload: unknown;
          };

          // Ping/pong (keepalive)
          if (msg.type === 'ping') {
            socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
            return;
          }

          // Typing indicator (metadane — nie treść)
          // conversationId = sorted join of two userIds: "userA:userB"
          if (msg.type === 'typing' && userId) {
            const { conversationId } = msg.payload as { conversationId: string };
            // Extract the other user's ID from conversationId
            const parts = conversationId.split(':');
            const otherUserId = parts.find((p) => p !== userId);
            if (otherUserId) {
              await pub.publish(
                `typing:${otherUserId}`,
                JSON.stringify({ conversationId, userId, ts: Date.now() })
              );
            }
          }
        } catch {
          // Ignoruj nieprawidłowe wiadomości
        }
      });

      // Cleanup przy rozłączeniu
      socket.on('close', async () => {
        if (userId) {
          connectedClients.get(userId)?.delete(socket);
          if (connectedClients.get(userId)?.size === 0) {
            connectedClients.delete(userId);
          }
          await pub.publish(`presence:${userId}`, JSON.stringify({ online: false, ts: Date.now() }));
          fastify.log.info({ userId }, 'WebSocket disconnected');
        }
        subscriber.disconnect();
      });

    } catch (err) {
      fastify.log.error(err, 'WebSocket auth error');
      socket.close(4001, 'Unauthorized');
    }
  });
};

/**
 * Wyślij wiadomość do połączonego klienta (in-process delivery).
 * Wywoływane przez message routes gdy odbiorca jest online na tej instancji.
 */
export function deliverToConnected(userId: string, payload: unknown): boolean {
  const sockets = connectedClients.get(userId);
  if (!sockets || sockets.size === 0) return false;

  const data = JSON.stringify(payload);
  let delivered = false;

  for (const socket of sockets) {
    if (socket.readyState === socket.OPEN) {
      socket.send(data);
      delivered = true;
    }
  }

  return delivered;
}
