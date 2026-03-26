import type { FastifyRequest, FastifyReply } from 'fastify';

export interface JWTPayload {
  id: string;       // user UUID
  deviceId: string; // device UUID
  iat: number;
  exp: number;
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    await request.jwtVerify<JWTPayload>();
  } catch {
    reply.status(401).send({ error: 'Unauthorized' });
  }
}
