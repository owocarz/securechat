/**
 * SCHEMAT BAZY DANYCH — SecureChat
 *
 * Zasada Zero-Knowledge:
 *   - Serwer przechowuje WYŁĄCZNIE klucze publiczne
 *   - Treść wiadomości jest zaszyfrowana E2EE (opaque blob)
 *   - Serwer nie może odszyfrować żadnej wiadomości
 *
 * Model kluczy Signal Protocol (X3DH):
 *   IK  = Identity Key       (długoterminowy, per-device)
 *   SPK = Signed PreKey      (rotacja co ~7 dni)
 *   OPK = One-Time PreKey    (jednorazowy, zużywany przy inicjacji sesji)
 */

import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  index,
  uniqueIndex,
  customType,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

const bytea = customType<{ data: Buffer }>({
  dataType() { return 'bytea'; },
});

// ─────────────────────────────────────────────────────────────
// USERS
// Przechowujemy hash numeru/emaila (Argon2id) — nie plaintext
// ─────────────────────────────────────────────────────────────
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    // Hash numeru telefonu (Argon2id) — do wyszukiwania bez ujawniania
    phoneHash: text('phone_hash').notNull().unique(),
    username: text('username').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  },
  (t) => ({
    phoneHashIdx: uniqueIndex('users_phone_hash_idx').on(t.phoneHash),
    usernameIdx: uniqueIndex('users_username_idx').on(t.username),
  })
);

// ─────────────────────────────────────────────────────────────
// DEVICES
// Jeden user może mieć wiele urządzeń (np. telefon + tablet)
// Każde urządzenie ma własny zestaw kluczy
// ─────────────────────────────────────────────────────────────
export const devices = pgTable(
  'devices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Klucz tożsamości urządzenia (Curve25519 X25519 pub key, base64)
    identityKeyPub: text('identity_key_pub').notNull(),
    // Klucz podpisywania SPK (Ed25519 pub key, base64)
    signingKeyPub: text('signing_key_pub').notNull(),
    // Registration ID — losowy int 1-16380 (zgodnie ze spec Signal)
    registrationId: integer('registration_id').notNull(),
    // Nazwa urządzenia (opcjonalnie, szyfrowana po stronie klienta)
    deviceName: text('device_name'),
    lastActive: timestamp('last_active', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    userIdIdx: index('devices_user_id_idx').on(t.userId),
    // Unikalność: jeden identityKey per device
    identityKeyIdx: uniqueIndex('devices_identity_key_idx').on(t.identityKeyPub),
  })
);

// ─────────────────────────────────────────────────────────────
// SIGNED PREKEYS (SPK)
// Rotowane co ~7 dni, podpisane kluczem tożsamości
// Serwer weryfikuje podpis przy upload
// ─────────────────────────────────────────────────────────────
export const signedPreKeys = pgTable(
  'signed_pre_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    keyId: integer('key_id').notNull(),
    // Klucz publiczny Curve25519 (base64)
    publicKey: text('public_key').notNull(),
    // Podpis Ed25519 klucza publicznego przez IK (base64)
    signature: text('signature').notNull(),
    // Znacznik aktywności — tylko jeden aktywny SPK per device
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => ({
    deviceIdIdx: index('spk_device_id_idx').on(t.deviceId),
    activeIdx: index('spk_active_idx').on(t.deviceId, t.isActive),
  })
);

// ─────────────────────────────────────────────────────────────
// ONE-TIME PREKEYS (OPK)
// Pula ~100 kluczy jednorazowych per device
// Zużywany dokładnie raz przy inicjalizacji sesji X3DH
// ─────────────────────────────────────────────────────────────
export const oneTimePreKeys = pgTable(
  'one_time_pre_keys',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    keyId: integer('key_id').notNull(),
    publicKey: text('public_key').notNull(),
    // Po wydaniu klucza — null; pole używamy do soft-delete
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    deviceIdIdx: index('opk_device_id_idx').on(t.deviceId),
    // Szybkie wyszukiwanie dostępnych kluczy
    availableIdx: index('opk_available_idx').on(t.deviceId, t.usedAt),
  })
);

// ─────────────────────────────────────────────────────────────
// MESSAGES (store-and-forward)
// Serwer przechowuje zaszyfrowane wiadomości do momentu dostarczenia
// Po dostarczeniu — usuwane (lub archiwizowane zaszyfrowane)
// ─────────────────────────────────────────────────────────────
export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    senderId: uuid('sender_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    recipientDeviceId: uuid('recipient_device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    // Typ wiadomości Signal Protocol
    messageType: integer('message_type').notNull(), // 1=PreKeyMessage, 3=Message
    // Zaszyfrowany payload (opaque binary — serwer nie może odczytać)
    ciphertext: bytea('ciphertext').notNull(),
    // Dla wiadomości X3DH (PreKeyMessage) — klucz efemeryczny nadawcy
    senderEphemeralKeyPub: text('sender_ephemeral_key_pub'),
    // Klucz tożsamości nadawcy (potrzebny odbiorcy do X3DH init)
    senderIdentityKeyPub: text('sender_identity_key_pub'),
    // Nagłówek Double Ratchet (JSON: {dh, pn, n}) — potrzebny do odszyfrowania
    ratchetHeader: text('ratchet_header'),
    // Licznik ratchet (do kolejkowania out-of-order)
    messageIndex: integer('message_index').notNull().default(0),
    delivered: boolean('delivered').notNull().default(false),
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    recipientIdx: index('messages_recipient_idx').on(t.recipientId, t.delivered),
    recipientDeviceIdx: index('messages_recipient_device_idx').on(t.recipientDeviceId),
    senderIdx: index('messages_sender_idx').on(t.senderId),
  })
);

// ─────────────────────────────────────────────────────────────
// SESSIONS (metadane sesji — NIE klucze sesji!)
// Serwer przechowuje TYLKO metadane, klucze sesji są na urządzeniu
// ─────────────────────────────────────────────────────────────
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    remoteDeviceId: uuid('remote_device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    // Sesja zainicjowana (X3DH zakończony)
    established: boolean('established').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    devicePairIdx: uniqueIndex('sessions_device_pair_idx').on(t.deviceId, t.remoteDeviceId),
  })
);

// ─────────────────────────────────────────────────────────────
// AUTH TOKENS (refresh tokens — per device)
// ─────────────────────────────────────────────────────────────
export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    // Hash tokenu (SHA-256) — nie przechowujemy plaintext
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    tokenHashIdx: uniqueIndex('auth_tokens_hash_idx').on(t.tokenHash),
    deviceIdx: index('auth_tokens_device_idx').on(t.deviceId),
  })
);

// ─────────────────────────────────────────────────────────────
// RELATIONS (dla Drizzle query builder)
// ─────────────────────────────────────────────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  devices: many(devices),
  sentMessages: many(messages, { relationName: 'sender' }),
  receivedMessages: many(messages, { relationName: 'recipient' }),
}));

export const devicesRelations = relations(devices, ({ one, many }) => ({
  user: one(users, { fields: [devices.userId], references: [users.id] }),
  signedPreKeys: many(signedPreKeys),
  oneTimePreKeys: many(oneTimePreKeys),
  authTokens: many(authTokens),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  sender: one(users, {
    fields: [messages.senderId],
    references: [users.id],
    relationName: 'sender',
  }),
  recipient: one(users, {
    fields: [messages.recipientId],
    references: [users.id],
    relationName: 'recipient',
  }),
}));

// Typy TypeScript generowane ze schematu
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Device = typeof devices.$inferSelect;
export type NewDevice = typeof devices.$inferInsert;
export type SignedPreKey = typeof signedPreKeys.$inferSelect;
export type OneTimePreKey = typeof oneTimePreKeys.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type NewMessage = typeof messages.$inferInsert;
