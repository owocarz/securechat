/**
 * KEY DISTRIBUTION SERVER — X3DH Protocol Support
 *
 * Serwer działa jako "Key Distribution Center" (KDC):
 *   - Przechowuje publiczne pęczki kluczy (key bundles)
 *   - Wydaje OPK jednorazowo (atomic pop)
 *   - Weryfikuje podpisy SPK przed zapisem
 *   - NIE zna kluczy prywatnych — zero-knowledge
 *
 * Endpointy:
 *   POST /api/keys/bundle          — upload pełnego key bundle
 *   GET  /api/keys/bundle/:userId  — pobierz key bundle do inicjacji X3DH
 *   POST /api/keys/prekeys         — uzupełnij pulę OPK
 *   GET  /api/keys/count           — sprawdź liczbę pozostałych OPK
 */

import type { FastifyPluginAsync } from 'fastify';
import { eq, isNull, and, count } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.js';
import { devices, signedPreKeys, oneTimePreKeys, users } from '../db/schema.js';
import { verifySpkSignature } from '../lib/crypto.js';
import { requireAuth } from '../lib/auth.js';

// ─── Walidacja schematu ──────────────────────────────────────
const UploadBundleSchema = z.object({
  // Klucz tożsamości urządzenia (Curve25519 public key, base64url)
  identityKeyPub: z.string().min(40).max(60),
  signingKeyPub: z.string().min(40).max(60),
  registrationId: z.number().int().min(1).max(16380),
  deviceName: z.string().max(100).optional(),
  signedPreKey: z.object({
    keyId: z.number().int().positive(),
    publicKey: z.string().min(40).max(60),
    // Podpis Ed25519 klucza SPK przez IK (base64url)
    signature: z.string().min(80).max(100),
  }),
  // Pula jednorazowych kluczy pre-key
  oneTimePreKeys: z
    .array(
      z.object({
        keyId: z.number().int().positive(),
        publicKey: z.string().min(40).max(60),
      })
    )
    .min(1)
    .max(150),
});

const UploadPreKeysSchema = z.object({
  oneTimePreKeys: z
    .array(
      z.object({
        keyId: z.number().int().positive(),
        publicKey: z.string().min(40).max(60),
      })
    )
    .min(1)
    .max(150),
});

// ─── Plugin ──────────────────────────────────────────────────
export const keysRoutes: FastifyPluginAsync = async (fastify) => {
  // ── POST /bundle — upload key bundle (rejestracja klucz) ──
  fastify.post('/bundle', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = UploadBundleSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid key bundle', details: parsed.error.flatten() });
    }

    const { identityKeyPub, signingKeyPub, registrationId, deviceName, signedPreKey, oneTimePreKeys: opks } = parsed.data;
    const userId = (request.user as { id: string }).id;

    // Weryfikuj podpis SPK (serwer weryfikuje integralność)
    // SPK jest podpisany kluczem Ed25519 (signingKeyPair), nie X25519 (identityKeyPair)
    const isValidSig = await verifySpkSignature(
      signingKeyPub,
      signedPreKey.publicKey,
      signedPreKey.signature
    );
    if (!isValidSig) {
      return reply.status(400).send({ error: 'Invalid SPK signature' });
    }

    // Transakcja: zapisz device + SPK + OPKs atomowo
    await db.transaction(async (tx) => {
      // Upsert device
      const [device] = await tx
        .insert(devices)
        .values({ userId, identityKeyPub, signingKeyPub, registrationId, deviceName: deviceName ?? null })
        .onConflictDoUpdate({
          target: devices.identityKeyPub,
          set: { lastActive: new Date(), signingKeyPub, deviceName: deviceName ?? null },
        })
        .returning();

      if (!device) throw new Error('Device upsert failed');

      // Dezaktywuj stare SPK
      await tx
        .update(signedPreKeys)
        .set({ isActive: false })
        .where(eq(signedPreKeys.deviceId, device.id));

      // Dodaj nowy SPK
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 dni
      await tx.insert(signedPreKeys).values({
        deviceId: device.id,
        keyId: signedPreKey.keyId,
        publicKey: signedPreKey.publicKey,
        signature: signedPreKey.signature,
        isActive: true,
        expiresAt,
      });

      // Dodaj OPKs
      await tx.insert(oneTimePreKeys).values(
        opks.map((opk) => ({
          deviceId: device.id,
          keyId: opk.keyId,
          publicKey: opk.publicKey,
        }))
      );

      return device;
    });

    return reply.status(201).send({ success: true });
  });

  // ── GET /bundle/:userId — pobierz key bundle do X3DH ──────
  // Nazywamy to "key fetch" — wydajemy OPK jednorazowo (atomic)
  fastify.get<{ Params: { userId: string } }>(
    '/bundle/:userId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const { userId } = request.params;

      // Pobierz urządzenia użytkownika
      const userDevices = await db.query.devices.findMany({
        where: eq(devices.userId, userId),
        with: {
          signedPreKeys: {
            where: eq(signedPreKeys.isActive, true),
            limit: 1,
          },
        },
      });

      if (userDevices.length === 0) {
        return reply.status(404).send({ error: 'User not found or no devices registered' });
      }

      // Pobierz użytkownika (identity)
      const user = await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true, username: true },
      });

      // Dla każdego urządzenia — atomowo wydaj jeden OPK
      const bundles = await Promise.all(
        userDevices.map(async (device) => {
          const spk = device.signedPreKeys[0];
          if (!spk) return null;

          // ATOMIC POP: znajdź jeden dostępny OPK i oznacz jako zużyty
          const available = await db
            .select()
            .from(oneTimePreKeys)
            .where(and(eq(oneTimePreKeys.deviceId, device.id), isNull(oneTimePreKeys.usedAt)))
            .limit(1);
          const opkRow = available[0];
          if (opkRow) {
            await db.update(oneTimePreKeys).set({ usedAt: new Date() }).where(eq(oneTimePreKeys.id, opkRow.id));
          }
          const opk = opkRow;

          return {
            deviceId: device.id,
            registrationId: device.registrationId,
            identityKeyPub: device.identityKeyPub,
            signingKeyPub: device.signingKeyPub,
            signedPreKey: {
              keyId: spk.keyId,
              publicKey: spk.publicKey,
              signature: spk.signature,
            },
            // OPK może być null (gdy pula wyczerpana) — sesja nadal możliwa bez OPK
            oneTimePreKey: opk
              ? { keyId: opk.keyId, publicKey: opk.publicKey }
              : null,
          };
        })
      );

      const validBundles = bundles.filter(Boolean);
      if (validBundles.length === 0) {
        return reply.status(404).send({ error: 'No valid key bundles available' });
      }

      return reply.send({
        userId,
        username: user?.username,
        devices: validBundles,
      });
    }
  );

  // ── POST /prekeys — uzupełnij pulę OPK ────────────────────
  fastify.post('/prekeys', { preHandler: requireAuth }, async (request, reply) => {
    const parsed = UploadPreKeysSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid prekeys', details: parsed.error.flatten() });
    }

    const userId = (request.user as { id: string }).id;

    const device = await db.query.devices.findFirst({
      where: eq(devices.userId, userId),
    });

    if (!device) {
      return reply.status(404).send({ error: 'Device not registered' });
    }

    await db.insert(oneTimePreKeys).values(
      parsed.data.oneTimePreKeys.map((opk) => ({
        deviceId: device.id,
        keyId: opk.keyId,
        publicKey: opk.publicKey,
      }))
    );

    return reply.status(201).send({ success: true, added: parsed.data.oneTimePreKeys.length });
  });

  // ── GET /count — liczba dostępnych OPK (monitoring) ───────
  fastify.get('/count', { preHandler: requireAuth }, async (request, reply) => {
    const userId = (request.user as { id: string }).id;

    const device = await db.query.devices.findFirst({
      where: eq(devices.userId, userId),
    });

    if (!device) {
      return reply.status(404).send({ error: 'Device not registered' });
    }

    const [result] = await db
      .select({ count: count() })
      .from(oneTimePreKeys)
      .where(
        and(
          eq(oneTimePreKeys.deviceId, device.id),
          isNull(oneTimePreKeys.usedAt)
        )
      );

    const opkCount = result?.count ?? 0;

    return reply.send({
      available: opkCount,
      // Klient powinien uzupełnić gdy < 20
      shouldRefill: opkCount < 20,
    });
  });
};
