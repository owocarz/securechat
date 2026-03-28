/**
 * PRIMITIVES KRYPTOGRAFICZNE
 *
 * Wszystkie operacje kryptograficzne wykonywane są wyłącznie
 * po stronie klienta. Klucze prywatne NIGDY nie opuszczają urządzenia.
 *
 * Używamy:
 *   - @noble/curves → Curve25519 (X25519) + Ed25519
 *   - @noble/hashes → HKDF-SHA256, HMAC-SHA256
 *   - WebCrypto API → AES-256-GCM (szyfrowanie symetryczne)
 */

import { x25519 } from '@noble/curves/ed25519';
import { ed25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { hmac } from '@noble/hashes/hmac';

// ─── Typy ────────────────────────────────────────────────────
export type PrivKey = Uint8Array;
export type PubKey = Uint8Array;
export type KeyPair = { privateKey: PrivKey; publicKey: PubKey };

// ─── Curve25519 (X25519) — wymiana kluczy ────────────────────

/** Generuj parę kluczy X25519 */
export function generateX25519KeyPair(): KeyPair {
  const privateKey = x25519.utils.randomPrivateKey();
  const publicKey = x25519.getPublicKey(privateKey);
  return { privateKey, publicKey };
}

/** Diffie-Hellman X25519: oblicz shared secret */
export function dh(privateKey: PrivKey, publicKey: PubKey): Uint8Array {
  return x25519.getSharedSecret(privateKey, publicKey);
}

// ─── Ed25519 — podpisy cyfrowe ────────────────────────────────

/** Generuj parę kluczy Ed25519 (do podpisywania SPK) */
export function generateEd25519KeyPair(): KeyPair {
  const privateKey = ed25519.utils.randomPrivateKey();
  const publicKey = ed25519.getPublicKey(privateKey);
  return { privateKey, publicKey };
}

/** Podpisz wiadomość kluczem Ed25519 */
export function sign(privateKey: PrivKey, message: Uint8Array): Uint8Array {
  return ed25519.sign(message, privateKey);
}

/** Weryfikuj podpis Ed25519 */
export function verify(publicKey: PubKey, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, message, publicKey);
  } catch {
    return false;
  }
}

// ─── HKDF-SHA256 ─────────────────────────────────────────────

const HKDF_INFO_ROOT = new TextEncoder().encode('SecureChat Root Key v1');
const HKDF_INFO_CHAIN = new TextEncoder().encode('SecureChat Chain Key v1');
const HKDF_INFO_MSG = new TextEncoder().encode('SecureChat Message Key v1');
const HKDF_INFO_X3DH = new TextEncoder().encode('SecureChat X3DH v1');

/** Derive Root Key + Chain Key z Input Key Material */
export function hkdfDeriveRootAndChain(
  ikm: Uint8Array,
  salt: Uint8Array
): { rootKey: Uint8Array; chainKey: Uint8Array } {
  const derived = hkdf(sha256, ikm, salt, HKDF_INFO_ROOT, 64);
  return {
    rootKey: derived.slice(0, 32),
    chainKey: derived.slice(32, 64),
  };
}

/** Derive klucza wiadomości z Chain Key */
export function deriveMessageKey(chainKey: Uint8Array): {
  messageKey: Uint8Array;
  nextChainKey: Uint8Array;
} {
  const messageKey = hmac(sha256, chainKey, HKDF_INFO_MSG);
  const nextChainKey = hmac(sha256, chainKey, HKDF_INFO_CHAIN);
  return { messageKey, nextChainKey };
}

/** X3DH master secret derivation */
export function deriveX3DHSecret(
  dh1: Uint8Array,
  dh2: Uint8Array,
  dh3: Uint8Array,
  dh4?: Uint8Array
): Uint8Array {
  // Concatenate DH outputs z F (0xFF padding) zgodnie ze specyfikacją Signal
  const F = new Uint8Array(32).fill(0xff);
  const inputs = dh4
    ? concat([F, dh1, dh2, dh3, dh4])
    : concat([F, dh1, dh2, dh3]);

  return hkdf(sha256, inputs, new Uint8Array(32), HKDF_INFO_X3DH, 32);
}

// ─── AES-256-GCM (WebCrypto) ──────────────────────────────────

/** Importuj klucz AES-GCM z raw bytes */
export async function importAesKey(keyBytes: Uint8Array): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/** Szyfruj AES-256-GCM — zwraca IV || ciphertext */
export async function aesGcmEncrypt(
  keyBytes: Uint8Array,
  plaintext: Uint8Array,
  associatedData?: Uint8Array
): Promise<Uint8Array> {
  const key = await importAesKey(keyBytes);
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit IV

  const encParams: AesGcmParams = { name: 'AES-GCM', iv };
  if (associatedData !== undefined) encParams.additionalData = associatedData;

  const ciphertext = await crypto.subtle.encrypt(
    encParams,
    key,
    plaintext.buffer as ArrayBuffer
  );

  // Format: IV (12B) || ciphertext+tag (N+16B)
  return concat([iv, new Uint8Array(ciphertext)]);
}

/** Odszyfruj AES-256-GCM z formatu IV || ciphertext */
export async function aesGcmDecrypt(
  keyBytes: Uint8Array,
  ivAndCiphertext: Uint8Array,
  associatedData?: Uint8Array
): Promise<Uint8Array> {
  const key = await importAesKey(keyBytes);
  const iv = ivAndCiphertext.slice(0, 12);
  const ciphertext = ivAndCiphertext.slice(12);

  const decParams: AesGcmParams = { name: 'AES-GCM', iv };
  if (associatedData !== undefined) decParams.additionalData = associatedData;

  const plaintext = await crypto.subtle.decrypt(
    decParams,
    key,
    ciphertext.buffer as ArrayBuffer
  );

  return new Uint8Array(plaintext);
}

// ─── Utilities ───────────────────────────────────────────────

export function concat(arrays: Uint8Array[]): Uint8Array {
  const totalLength = arrays.reduce((acc, arr) => acc + arr.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const arr of arrays) {
    result.set(arr, offset);
    offset += arr.length;
  }
  return result;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

export function base64ToBytes(base64: string): Uint8Array {
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Bezpieczne porównanie (constant-time) */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return result === 0;
}
