-- Add E2EE fields to messages table
-- senderIdentityKeyPub: needed by receiver for X3DH session init
-- ratchetHeader: Double Ratchet header {dh, pn, n} needed for decryption

ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "sender_identity_key_pub" text;
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "ratchet_header" text;
