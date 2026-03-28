-- SecureChat initial schema migration
-- Generated from Drizzle schema

CREATE TABLE IF NOT EXISTS "users" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "phone_hash" text NOT NULL UNIQUE,
    "username" text NOT NULL UNIQUE,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "last_seen_at" timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS "users_phone_hash_idx" ON "users" ("phone_hash");
CREATE UNIQUE INDEX IF NOT EXISTS "users_username_idx" ON "users" ("username");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "devices" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "identity_key_pub" text NOT NULL,
    "registration_id" integer NOT NULL,
    "device_name" text,
    "last_active" timestamptz DEFAULT now() NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "devices_user_id_idx" ON "devices" ("user_id");
CREATE UNIQUE INDEX IF NOT EXISTS "devices_identity_key_idx" ON "devices" ("identity_key_pub");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "signed_pre_keys" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "key_id" integer NOT NULL,
    "public_key" text NOT NULL,
    "signature" text NOT NULL,
    "is_active" boolean NOT NULL DEFAULT true,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "expires_at" timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS "spk_device_id_idx" ON "signed_pre_keys" ("device_id");
CREATE INDEX IF NOT EXISTS "spk_active_idx" ON "signed_pre_keys" ("device_id", "is_active");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "one_time_pre_keys" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "key_id" integer NOT NULL,
    "public_key" text NOT NULL,
    "used_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "opk_device_id_idx" ON "one_time_pre_keys" ("device_id");
CREATE INDEX IF NOT EXISTS "opk_available_idx" ON "one_time_pre_keys" ("device_id", "used_at");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "messages" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "sender_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "recipient_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
    "recipient_device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "message_type" integer NOT NULL,
    "ciphertext" bytea NOT NULL,
    "sender_ephemeral_key_pub" text,
    "message_index" integer NOT NULL DEFAULT 0,
    "delivered" boolean NOT NULL DEFAULT false,
    "delivered_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "messages_recipient_idx" ON "messages" ("recipient_id", "delivered");
CREATE INDEX IF NOT EXISTS "messages_recipient_device_idx" ON "messages" ("recipient_device_id");
CREATE INDEX IF NOT EXISTS "messages_sender_idx" ON "messages" ("sender_id");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "sessions" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "remote_device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "established" boolean NOT NULL DEFAULT false,
    "created_at" timestamptz DEFAULT now() NOT NULL,
    "updated_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "sessions_device_pair_idx" ON "sessions" ("device_id", "remote_device_id");

--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "auth_tokens" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "device_id" uuid NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
    "token_hash" text NOT NULL UNIQUE,
    "expires_at" timestamptz NOT NULL,
    "revoked_at" timestamptz,
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "auth_tokens_hash_idx" ON "auth_tokens" ("token_hash");
CREATE INDEX IF NOT EXISTS "auth_tokens_device_idx" ON "auth_tokens" ("device_id");
