/**
 * WEBRTC SIGNALING ROUTES
 *
 * Serwer przekazuje sygnały WebRTC (SDP offer/answer, ICE candidates)
 * pomiędzy uczestnikami rozmowy. Sygnały są zaszyfrowane E2EE przed
 * wysłaniem — serwer widzi tylko zaszyfrowane blobs.
 *
 * Faktyczny strumień audio/wideo jest P2P (DTLS-SRTP) — omija serwer.
 */

import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../lib/auth.js';
import { getRedis } from '../lib/redis.js';

const SignalSchema = z.object({
  targetUserId: z.string().uuid(),
  // Zaszyfrowany payload sygnału WebRTC (SDP/ICE)
  // Zaszyfrowany kluczem sesji Double Ratchet — serwer nie widzi treści
  encryptedSignal: z.string().max(32768),
  signalType: z.enum(['offer', 'answer', 'ice-candidate', 'hangup', 'ring']),
  callId: z.string().uuid(),
});

export const signalingRoutes: FastifyPluginAsync = async (fastify) => {
  // ── POST /signal — wyślij sygnał WebRTC ───────────────────
  fastify.post('/signal', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = SignalSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid signal' });
    }

    const senderId = (request.user as { id: string }).id;
    const { targetUserId, encryptedSignal, signalType, callId } = parsed.data;

    // Publish do Redis pub/sub → dostarczenie przez WebSocket
    const redis = getRedis();
    await redis.publish(
      `signal:${targetUserId}`,
      JSON.stringify({ senderId, encryptedSignal, signalType, callId, ts: Date.now() })
    );

    return reply.send({ sent: true });
  });
};
