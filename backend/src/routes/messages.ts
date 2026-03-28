/**
 * MESSAGES ROUTES — Store-and-Forward
 *
 * Serwer działa jako "poczta" — przyjmuje zaszyfrowane paczki
 * i dostarcza je do odbiorcy. Treść wiadomości jest opaque (base64).
 *
 * Serwer NIE może odczytać treści wiadomości.
 */

import type { FastifyPluginAsync } from 'fastify';
import { eq, and, desc } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { messages, devices } from '../db/schema.js';
import { requireAuth } from '../lib/auth.js';

const SendMessageSchema = z.object({
  recipientId: z.string().uuid(),
  recipientDeviceId: z.string().uuid(),
  // Typ wiadomości Signal Protocol:
  // 1 = PreKeyWhisperMessage (inicjacja X3DH)
  // 3 = WhisperMessage (zwykła wiadomość Double Ratchet)
  messageType: z.number().int().min(1).max(3),
  // Zaszyfrowany payload (base64) — opaque dla serwera
  ciphertext: z.string().min(1).max(65536), // max 64KB per message
  // Klucz efemeryczny (tylko dla PreKeyMessage)
  senderEphemeralKeyPub: z.string().optional(),
  messageIndex: z.number().int().min(0).default(0),
});

export const messagesRoutes: FastifyPluginAsync = async (fastify) => {
  // ── POST / — wyślij zaszyfrowaną wiadomość ─────────────────
  fastify.post('/', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = SendMessageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid message', details: parsed.error.flatten() });
    }

    const senderId = (request.user as { id: string }).id;
    const { recipientId, recipientDeviceId, messageType, ciphertext, senderEphemeralKeyPub, messageIndex } =
      parsed.data;

    // Nie pozwól na wysyłanie wiadomości do samego siebie
    if (senderId === recipientId) {
      return reply.status(400).send({ error: 'Cannot send message to yourself' });
    }

    // Sprawdź czy urządzenie odbiorcy istnieje
    const recipientDevice = await db.query.devices.findFirst({
      where: and(eq(devices.id, recipientDeviceId), eq(devices.userId, recipientId)),
    });

    if (!recipientDevice) {
      return reply.status(404).send({ error: 'Recipient device not found' });
    }

    const [message] = await db
      .insert(messages)
      .values({
        senderId,
        recipientId,
        recipientDeviceId,
        messageType,
        ciphertext: Buffer.from(ciphertext, 'base64'),
        senderEphemeralKeyPub: senderEphemeralKeyPub ?? null,
        messageIndex,
      })
      .returning({ id: messages.id });

    // Emit przez WebSocket (real-time delivery) — obsługiwane w ws/handler
    // Serwer próbuje dostarczyć natychmiastowo; jeśli offline — czeka w DB
    fastify.log.info({ messageId: message?.id, recipientId }, 'Message stored');

    return reply.status(202).send({ messageId: message?.id, queued: true });
  });

  // ── GET /pending — pobierz oczekujące wiadomości ───────────
  // Wywołuje po reconnect lub gdy brakuje wiadomości
  fastify.get('/pending', { preHandler: requireAuth }, async (request, reply) => {
    const userId = (request.user as { id: string }).id;

    const pending = await db.query.messages.findMany({
      where: and(eq(messages.recipientId, userId), eq(messages.delivered, false)),
      orderBy: [desc(messages.createdAt)],
      limit: 1000,
      columns: {
        id: true,
        senderId: true,
        messageType: true,
        ciphertext: true,
        senderEphemeralKeyPub: true,
        messageIndex: true,
        createdAt: true,
      },
    });

    // Serialize binary ciphertext do base64
    const serialized = pending.map((m) => ({
      ...m,
      ciphertext: Buffer.from(m.ciphertext as Buffer).toString('base64'),
    }));

    return reply.send({ messages: serialized, count: serialized.length });
  });

  // ── POST /ack — potwierdź odbiór wiadomości ────────────────
  fastify.post<{ Body: { messageIds: string[] } }>(
    '/ack',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { messageIds } = request.body ?? {};
      if (!Array.isArray(messageIds) || messageIds.length === 0) {
        return reply.status(400).send({ error: 'messageIds required' });
      }

      const userId = (request.user as { id: string }).id;

      // Oznacz jako dostarczone (soft delete — w produkcji można usuwać)
      await db
        .update(messages)
        .set({ delivered: true, deliveredAt: new Date() })
        .where(
          and(
            eq(messages.recipientId, userId),
            eq(messages.delivered, false)
          )
        );

      return reply.send({ acked: messageIds.length });
    }
  );
};
