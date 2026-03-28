/**
 * X3DH — Extended Triple Diffie-Hellman
 *
 * Protokół inicjalizacji sesji E2EE zgodny ze specyfikacją Signal.
 * Ref: https://signal.org/docs/specifications/x3dh/
 *
 * Strona nadawcy (Alice):
 *   1. Pobiera key bundle Boba z serwera
 *   2. Weryfikuje podpis SPK Boba
 *   3. Generuje klucz efemeryczny EK_A
 *   4. Oblicza 4 wartości DH: DH1..DH4
 *   5. Derive master secret → inicjalizuje Double Ratchet
 *   6. Wysyła wiadomość z IK_A_pub, EK_A_pub + zaszyfrowaną treścią
 *
 * Strona odbiorcy (Bob):
 *   1. Odbiera inicjalną wiadomość z IK_A_pub, EK_A_pub
 *   2. Odtwarza te same 4 wartości DH (ma klucze prywatne)
 *   3. Derive master secret → inicjalizuje Double Ratchet
 *   4. Odszyfrowuje wiadomość
 */

import {
  generateX25519KeyPair,
  generateEd25519KeyPair,
  dh,
  sign,
  verify,
  deriveX3DHSecret,
  bytesToBase64,
  base64ToBytes,
  type KeyPair,
} from './primitives.js';

// ─── Typy ────────────────────────────────────────────────────

export interface IdentityKeyBundle {
  identityKeyPair: KeyPair;         // IK — długoterminowy klucz tożsamości
  signingKeyPair: KeyPair;          // Ed25519 do podpisywania SPK
}

export interface SignedPreKeyBundle {
  keyPair: KeyPair;
  keyId: number;
  signature: Uint8Array;
}

export interface OneTimePreKey {
  keyPair: KeyPair;
  keyId: number;
}

export interface LocalKeyBundle {
  identity: IdentityKeyBundle;
  signedPreKey: SignedPreKeyBundle;
  oneTimePreKeys: OneTimePreKey[];
}

export interface RemoteKeyBundle {
  userId: string;
  deviceId: string;
  registrationId: number;
  identityKeyPub: Uint8Array;       // IK_B publiczny (X25519)
  signingKeyPub: Uint8Array;        // Signing key Ed25519 do weryfikacji SPK
  signedPreKey: {
    keyId: number;
    publicKey: Uint8Array;           // SPK_B publiczny
    signature: Uint8Array;           // Podpis Ed25519
  };
  oneTimePreKey?: {
    keyId: number;
    publicKey: Uint8Array;           // OPK_B publiczny (opcjonalny)
  };
}

export interface X3DHInitResult {
  masterSecret: Uint8Array;
  ephemeralKeyPub: Uint8Array;
  usedOneTimePreKeyId: number | null;
  associatedData: Uint8Array;
}

export interface X3DHResponseResult {
  masterSecret: Uint8Array;
  associatedData: Uint8Array;
}

// ─── Generowanie kluczy lokalnych ────────────────────────────

/** Wygeneruj pełny key bundle dla nowego urządzenia */
export function generateLocalKeyBundle(opkCount = 100): LocalKeyBundle {
  // Klucz tożsamości — Curve25519 dla DH, Ed25519 dla podpisów
  const identityKeyPair = generateX25519KeyPair();
  const signingKeyPair = generateEd25519KeyPair();

  // Signed PreKey — podpisany kluczem Ed25519
  const spkPair = generateX25519KeyPair();
  const spkSignature = sign(signingKeyPair.privateKey, spkPair.publicKey);

  const signedPreKey: SignedPreKeyBundle = {
    keyPair: spkPair,
    keyId: 1,
    signature: spkSignature,
  };

  // Pula 100 jednorazowych kluczy pre-key
  const oneTimePreKeys: OneTimePreKey[] = Array.from({ length: opkCount }, (_, i) => ({
    keyPair: generateX25519KeyPair(),
    keyId: i + 1,
  }));

  return {
    identity: { identityKeyPair, signingKeyPair },
    signedPreKey,
    oneTimePreKeys,
  };
}

/** Wygeneruj nowy Signed PreKey (rotacja co 7 dni) */
export function generateSignedPreKey(
  signingKeyPair: KeyPair,
  keyId: number
): SignedPreKeyBundle {
  const keyPair = generateX25519KeyPair();
  const signature = sign(signingKeyPair.privateKey, keyPair.publicKey);
  return { keyPair, keyId, signature };
}

/** Wygeneruj dodatkowe OPKs (uzupełnienie puli) */
export function generateOneTimePreKeys(
  startId: number,
  count: number
): OneTimePreKey[] {
  return Array.from({ length: count }, (_, i) => ({
    keyPair: generateX25519KeyPair(),
    keyId: startId + i,
  }));
}

// ─── Serialization dla API ───────────────────────────────────

/** Serializuj key bundle do formatu API (tylko klucze publiczne) */
export function serializeKeyBundleForUpload(bundle: LocalKeyBundle) {
  return {
    identityKeyPub: bytesToBase64(bundle.identity.identityKeyPair.publicKey),
    signingKeyPub: bytesToBase64(bundle.identity.signingKeyPair.publicKey),
    registrationId: Math.floor(Math.random() * 16380) + 1,
    signedPreKey: {
      keyId: bundle.signedPreKey.keyId,
      publicKey: bytesToBase64(bundle.signedPreKey.keyPair.publicKey),
      signature: bytesToBase64(bundle.signedPreKey.signature),
    },
    oneTimePreKeys: bundle.oneTimePreKeys.map((opk) => ({
      keyId: opk.keyId,
      publicKey: bytesToBase64(opk.keyPair.publicKey),
    })),
  };
}

/** Deserializuj RemoteKeyBundle z odpowiedzi API */
export function deserializeRemoteBundle(raw: {
  userId: string;
  deviceId: string;
  registrationId: number;
  identityKeyPub: string;
  signingKeyPub: string;
  signedPreKey: { keyId: number; publicKey: string; signature: string };
  oneTimePreKey?: { keyId: number; publicKey: string };
}): RemoteKeyBundle {
  return {
    userId: raw.userId,
    deviceId: raw.deviceId,
    registrationId: raw.registrationId,
    identityKeyPub: base64ToBytes(raw.identityKeyPub),
    signingKeyPub: base64ToBytes(raw.signingKeyPub),
    signedPreKey: {
      keyId: raw.signedPreKey.keyId,
      publicKey: base64ToBytes(raw.signedPreKey.publicKey),
      signature: base64ToBytes(raw.signedPreKey.signature),
    },
    oneTimePreKey: raw.oneTimePreKey
      ? {
          keyId: raw.oneTimePreKey.keyId,
          publicKey: base64ToBytes(raw.oneTimePreKey.publicKey),
        }
      : undefined,
  };
}

// ─── X3DH Nadawca (Alice) ────────────────────────────────────

/**
 * X3DH Sender (Alice inicjuje sesję):
 *
 * master_secret = HKDF(
 *   DH(IK_A, SPK_B) ||    ← autentykacja
 *   DH(EK_A, IK_B)  ||    ← forward secrecy
 *   DH(EK_A, SPK_B) ||    ← forward secrecy
 *   DH(EK_A, OPK_B)       ← jednorazowość (opcjonalnie)
 * )
 */
export function x3dhSenderInit(
  localBundle: LocalKeyBundle,
  remoteBundle: RemoteKeyBundle
): X3DHInitResult {
  // Weryfikuj podpis SPK Boba (autentykacja)
  // SPK jest podpisany kluczem Ed25519 (signingKeyPub), nie X25519 (identityKeyPub)
  const isValidSpk = verify(
    remoteBundle.signingKeyPub,
    remoteBundle.signedPreKey.publicKey,
    remoteBundle.signedPreKey.signature
  );

  if (!isValidSpk) {
    throw new Error('X3DH: Invalid SPK signature — potential MITM attack!');
  }

  // Generuj jednorazowy klucz efemeryczny
  const ephemeralKeyPair = generateX25519KeyPair();

  const IK_A_priv = localBundle.identity.identityKeyPair.privateKey;
  const EK_A_priv = ephemeralKeyPair.privateKey;
  const IK_B_pub = remoteBundle.identityKeyPub;
  const SPK_B_pub = remoteBundle.signedPreKey.publicKey;

  // Cztery wartości DH
  const dh1 = dh(IK_A_priv, SPK_B_pub);  // DH(IK_A, SPK_B)
  const dh2 = dh(EK_A_priv, IK_B_pub);   // DH(EK_A, IK_B)
  const dh3 = dh(EK_A_priv, SPK_B_pub);  // DH(EK_A, SPK_B)

  let masterSecret: Uint8Array;
  let usedOneTimePreKeyId: number | null = null;

  if (remoteBundle.oneTimePreKey) {
    const OPK_B_pub = remoteBundle.oneTimePreKey.publicKey;
    const dh4 = dh(EK_A_priv, OPK_B_pub); // DH(EK_A, OPK_B)
    masterSecret = deriveX3DHSecret(dh1, dh2, dh3, dh4);
    usedOneTimePreKeyId = remoteBundle.oneTimePreKey.keyId;
  } else {
    masterSecret = deriveX3DHSecret(dh1, dh2, dh3);
  }

  // Associated Data = IK_A_pub || IK_B_pub (dla AEAD)
  const IK_A_pub = localBundle.identity.identityKeyPair.publicKey;
  const associatedData = new Uint8Array(IK_A_pub.length + IK_B_pub.length);
  associatedData.set(IK_A_pub, 0);
  associatedData.set(IK_B_pub, IK_A_pub.length);

  // Wyczyść wrażliwe dane z pamięci (nie możemy tego gwarantować w JS, ale staramy się)
  dh1.fill(0);
  dh2.fill(0);
  dh3.fill(0);

  return {
    masterSecret,
    ephemeralKeyPub: ephemeralKeyPair.publicKey,
    usedOneTimePreKeyId,
    associatedData,
  };
}

// ─── X3DH Odbiorca (Bob) ─────────────────────────────────────

/**
 * X3DH Receiver (Bob odtwarza master secret):
 * Bob ma dostęp do kluczy prywatnych SPK i OPK
 */
export function x3dhReceiverInit(
  localBundle: LocalKeyBundle,
  senderIdentityKeyPub: Uint8Array,
  senderEphemeralKeyPub: Uint8Array,
  usedOneTimePreKeyId: number | null
): X3DHResponseResult {
  const IK_B_priv = localBundle.identity.identityKeyPair.privateKey;
  const SPK_B_priv = localBundle.signedPreKey.keyPair.privateKey;
  const IK_A_pub = senderIdentityKeyPub;
  const EK_A_pub = senderEphemeralKeyPub;

  const dh1 = dh(SPK_B_priv, IK_A_pub);  // DH(SPK_B, IK_A) = DH(IK_A, SPK_B)
  const dh2 = dh(IK_B_priv, EK_A_pub);   // DH(IK_B, EK_A) = DH(EK_A, IK_B)
  const dh3 = dh(SPK_B_priv, EK_A_pub);  // DH(SPK_B, EK_A) = DH(EK_A, SPK_B)

  let masterSecret: Uint8Array;

  if (usedOneTimePreKeyId !== null) {
    const opk = localBundle.oneTimePreKeys.find((k) => k.keyId === usedOneTimePreKeyId);
    if (!opk) {
      throw new Error('X3DH Receiver: One-time prekey not found');
    }
    const dh4 = dh(opk.keyPair.privateKey, EK_A_pub); // DH(OPK_B, EK_A)
    masterSecret = deriveX3DHSecret(dh1, dh2, dh3, dh4);
  } else {
    masterSecret = deriveX3DHSecret(dh1, dh2, dh3);
  }

  // Associated Data = IK_A_pub || IK_B_pub
  const IK_B_pub = localBundle.identity.identityKeyPair.publicKey;
  const associatedData = new Uint8Array(IK_A_pub.length + IK_B_pub.length);
  associatedData.set(IK_A_pub, 0);
  associatedData.set(IK_B_pub, IK_A_pub.length);

  dh1.fill(0);
  dh2.fill(0);
  dh3.fill(0);

  return { masterSecret, associatedData };
}
