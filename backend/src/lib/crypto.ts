/**
 * Pomocnicze funkcje kryptograficzne po stronie serwera.
 *
 * WAŻNE: Serwer wykonuje TYLKO weryfikację podpisów kluczy publicznych.
 * Żadne operacje deszyfrowania nie są wykonywane po stronie serwera.
 */

import { ed25519 } from '@noble/curves/ed25519';

/**
 * Weryfikuje podpis Ed25519 klucza SPK.
 * Alice podpisuje swój Signed PreKey swoim Identity Key (Ed25519).
 * Serwer weryfikuje, że SPK pochodzi od właściciela IK.
 */
export async function verifySpkSignature(
  signingKeyPubBase64: string,
  spkPublicKeyBase64: string,
  signatureBase64: string
): Promise<boolean> {
  try {
    const signingKey = base64ToBytes(signingKeyPubBase64);
    const spkPublicKey = base64ToBytes(spkPublicKeyBase64);
    const signature = base64ToBytes(signatureBase64);

    // SPK is signed with Ed25519 signingKeyPair, NOT with X25519 identityKeyPair
    return ed25519.verify(signature, spkPublicKey, signingKey);
  } catch {
    return false;
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  // Obsługa base64url i standard base64
  const normalized = base64.replace(/-/g, '+').replace(/_/g, '/');
  const binary = Buffer.from(normalized, 'base64');
  return new Uint8Array(binary);
}

export function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}
