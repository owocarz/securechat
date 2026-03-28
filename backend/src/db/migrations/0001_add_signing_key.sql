-- Add signing_key_pub column to devices table
-- Ed25519 signing key is separate from X25519 identity key per Signal spec

ALTER TABLE "devices" ADD COLUMN IF NOT EXISTS "signing_key_pub" text;

-- Backfill existing rows with empty string (no existing devices in production yet)
UPDATE "devices" SET "signing_key_pub" = '' WHERE "signing_key_pub" IS NULL;

-- Make NOT NULL after backfill
ALTER TABLE "devices" ALTER COLUMN "signing_key_pub" SET NOT NULL;
