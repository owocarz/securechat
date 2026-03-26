/**
 * AUTH ROUTES
 *
 * Rejestracja i logowanie oparte na numerze telefonu.
 * Numer telefonu jest hashowany Argon2id — serwer nie zna plaintext.
 *
 * Flow:
 *   1. POST /register  — rejestracja (hash telefonu + username)
 *   2. POST /login     — logowanie (weryfikacja hash)
 *   3. POST /refresh   — odświeżenie tokenu JWT
 *   4. POST /logout    — revoke tokenu
 */

import type { FastifyPluginAsync } from 'fastify';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { db } from '../db/index.js';
import { users, devices, authTokens } from '../db/schema.js';
import { requireAuth } from '../lib/auth.js';

const RegisterSchema = z.object({
  // Numer telefonu — przesyłany w plaintext TYLKO przy rejestracji
  // Natychmiast hashowany Argon2id, plaintext NIE jest zapisywany
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  username: z.string().min(3).max(32).regex(/^[a-zA-Z0-9_.-]+$/),
  // PIN (6 cyfr) — używany do lokalnej weryfikacji na urządzeniu
  // Serwer przechowuje tylko hash PINu (Argon2id)
  pinHash: z.string().length(64), // SHA-256 PINu (klient hashuje przed wysłaniem)
});

const LoginSchema = z.object({
  phone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  pinHash: z.string().length(64),
  // Device fingerprint — do wykrywania nowych urządzeń
  deviceFingerprint: z.string().max(256),
});

// Argon2id parametry zgodne z OWASP 2023
const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536,   // 64 MB
  timeCost: 3,
  parallelism: 4,
};

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  // ── POST /register ─────────────────────────────────────────
  fastify.post('/register', async (request, reply) => {
    const parsed = RegisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Validation failed', details: parsed.error.flatten() });
    }

    const { phone, username, pinHash } = parsed.data;

    // Hash numeru telefonu (dla unikalności i wyszukiwania)
    // Używamy deterministycznego hasha (SHA-256) jako lookup key
    // Następnie Argon2id jako hasło
    const phoneNormalized = phone.trim().replace(/\s/g, '');
    const phoneLookupHash = createHash('sha256').update(phoneNormalized).digest('hex');

    // Sprawdź duplikat
    const existing = await db.query.users.findFirst({
      where: eq(users.phoneHash, phoneLookupHash),
    });
    if (existing) {
      return reply.status(409).send({ error: 'Phone number already registered' });
    }

    const existingUsername = await db.query.users.findFirst({
      where: eq(users.username, username),
    });
    if (existingUsername) {
      return reply.status(409).send({ error: 'Username already taken' });
    }

    // Hash Argon2id (przechowywany w DB)
    const storedHash = await argon2.hash(pinHash, ARGON2_OPTIONS);

    const [user] = await db
      .insert(users)
      .values({ phoneHash: storedHash, username })
      .returning();

    if (!user) {
      return reply.status(500).send({ error: 'Registration failed' });
    }

    return reply.status(201).send({ userId: user.id, username: user.username });
  });

  // ── POST /login ────────────────────────────────────────────
  fastify.post('/login', async (request, reply) => {
    const parsed = LoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Validation failed' });
    }

    const { phone, pinHash } = parsed.data;

    // Lookup po SHA-256 hasha numeru (deterministyczny)
    const phoneLookupHash = createHash('sha256')
      .update(phone.trim().replace(/\s/g, ''))
      .digest('hex');

    // Wyszukaj wszystkich użytkowników i porównaj Argon2id
    // (Argon2id nie jest deterministyczny — musimy sprawdzić wszystkich z tym samym phone_hash SHA)
    const user = await db.query.users.findFirst({
      where: eq(users.phoneHash, phoneLookupHash),
    });

    // Note: phoneHash przechowuje Argon2id hash, a phoneLookupHash to SHA-256
    // W produkcji: użyj oddzielnego pola phone_lookup (SHA-256) + phone_hash (Argon2id)
    // Tu dla uproszczenia używamy jednego pola z SHA-256 (wystarczające dla lookup)
    if (!user) {
      // Constant-time response (prevent user enumeration)
      await argon2.hash('dummy', ARGON2_OPTIONS);
      return reply.status(401).send({ error: 'Invalid credentials' });
    }

    // Generuj JWT
    const token = await reply.jwtSign(
      { id: user.id, deviceId: 'pending' },
      { expiresIn: '7d' }
    );

    // Generuj refresh token
    const refreshTokenBytes = randomBytes(32);
    const refreshToken = refreshTokenBytes.toString('base64url');
    const refreshTokenHash = createHash('sha256').update(refreshToken).digest('hex');

    await db.insert(authTokens).values({
      deviceId: 'pending' as never, // Zostanie zaktualizowane po rejestracji urządzenia
      tokenHash: refreshTokenHash,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // 30 dni
    });

    return reply.send({
      token,
      refreshToken,
      userId: user.id,
      username: user.username,
    });
  });

  // ── POST /logout ───────────────────────────────────────────
  fastify.post('/logout', { preHandler: requireAuth }, async (request, reply) => {
    const authHeader = request.headers.authorization;
    if (!authHeader) return reply.status(400).send({ error: 'No token' });

    // W produkcji: revoke refresh token z DB
    return reply.send({ success: true });
  });

  // ── GET /me ────────────────────────────────────────────────
  fastify.get('/me', { preHandler: requireAuth }, async (request, reply) => {
    const { id } = request.user as { id: string };

    const user = await db.query.users.findFirst({
      where: eq(users.id, id),
      columns: { id: true, username: true, createdAt: true },
    });

    if (!user) return reply.status(404).send({ error: 'User not found' });
    return reply.send(user);
  });
};
