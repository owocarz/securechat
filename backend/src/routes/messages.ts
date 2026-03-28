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
import { getRedis } from '../lib/redis.js';

const RatchetHeaderSchema = z.object({
  dh: z.string().min(1),   // public key base64
  pn: z.number().int().min(0),
  n: z.number().int().min(0),
});

const SendMessageSchema = z.object({
  recipientId: z.string().uuid(),
  recipientDeviceId: z.string().uuid(),
  // Typ wiadomości Signal Protocol:
  // 1 = PreKeyWhisperMessage (inicjacja X3DH)
  // 3 = WhisperMessage (zwykła wiadomość Double Ratchet)
  messageType: z.number().int().min(1).max(3),
  // Zaszyfrowany payload (base64) — opaque dla serwera
  ciphertext: z.string().min(1).max(65536),
  // Klucz efemeryczny (tylko dla PreKeyMessage, type=1)
  senderEphemeralKeyPub: z.string().optional(),
  // Klucz tożsamości nadawcy (potrzebny odbiorcy do X3DH init)
  senderIdentityKeyPub: z.string().optional(),
  // Nagłówek Double Ratchet — wymagany zawsze
  ratchetHeader: RatchetHeaderSchema,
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
    const {
      recipientId,
      recipientDeviceId,
      messageType,
      ciphertext,
      senderEphemeralKeyPub,
      senderIdentityKeyPub,
      ratchetHeader,
      messageIndex,
    } = parsed.data;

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
        senderIdentityKeyPub: senderIdentityKeyPub ?? null,
        ratchetHeader: JSON.stringify(ratchetHeader),
        messageIndex,
      })
      .returning({ id: messages.id });

    const messageId = message?.id;
    const timestamp = Date.now();

    // Real-time delivery: publish to Redis → WS handler pushes to recipient
    const redis = getRedis();
    await redis.publish(
      `msg:${recipientId}`,
      JSON.stringify({
        messageId,
        senderId,
        messageType,
        ciphertext,
        senderEphemeralKeyPub: senderEphemeralKeyPub ?? null,
        senderIdentityKeyPub: senderIdentityKeyPub ?? null,
        ratchetHeader,
        messageIndex,
        timestamp,
      })
    );

    fastify.log.info({ messageId, recipientId }, 'Message stored and published');

    return reply.status(202).send({ messageId, queued: true });
  });

  // ── GET /pending — pobierz oczekujące wiadomości ───────────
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
        senderIdentityKeyPub: true,
        ratchetHeader: true,
        messageIndex: true,
        createdAt: true,
      },
    });

    const serialized = pending.map((m) => ({
      messageId: m.id,
      senderId: m.senderId,
      messageType: m.messageType,
      ciphertext: Buffer.from(m.ciphertext as Buffer).toString('base64'),
      senderEphemeralKeyPub: m.senderEphemeralKeyPub,
      senderIdentityKeyPub: m.senderIdentityKeyPub,
      ratchetHeader: m.ratchetHeader ? JSON.parse(m.ratchetHeader) : null,
      messageIndex: m.messageIndex,
      timestamp: new Date(m.createdAt).getTime(),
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
