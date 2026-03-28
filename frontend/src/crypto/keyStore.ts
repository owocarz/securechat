/**
 * KEY STORE — Bezpieczne przechowywanie kluczy w IndexedDB
 *
 * Klucze prywatne są szyfrowane w IndexedDB przy użyciu WebCrypto API.
 * Master key jest chroniony przez PIN użytkownika (PBKDF2 / Argon2id w WASM).
 *
 * NIGDY nie eksportujemy kluczy prywatnych poza to store.
 *
 * Struktura IndexedDB:
 *   - identity_keys: IK para kluczy
 *   - signed_prekeys: SPK historia
 *   - one_time_prekeys: OPK pula
 *   - ratchet_sessions: stany sesji Double Ratchet (zaszyfrowane)
 *   - messages: lokalne wiadomości (zaszyfrowane)
 */

import { openDB, type IDBPDatabase } from 'idb';
import { aesGcmEncrypt, aesGcmDecrypt, bytesToBase64, base64ToBytes } from './primitives.js';
import type { LocalKeyBundle } from './x3dh.js';
import { serializeRatchetState, deserializeRatchetState, type RatchetState } from './doubleRatchet.js';

const DB_NAME = 'securechat_keys';
const DB_VERSION = 1;

// ─── Typy ────────────────────────────────────────────────────

interface StoredIdentity {
  id: 'local';
  // Zaszyfrowane klucze (master key z PIN)
  encryptedBundle: string;  // base64
  publicKeyBundle: {
    identityKeyPub: string;
    signingKeyPub: string;
    signedPreKeyPub: string;
    signedPreKeyId: number;
    signedPreKeySig: string;
  };
  createdAt: number;
}

interface StoredSession {
  sessionId: string;   // `${localDeviceId}:${remoteDeviceId}`
  encryptedState: string;  // base64 zaszyfrowanego stanu ratchet
  updatedAt: number;
}

interface StoredMessage {
  id: string;
  conversationId: string;
  senderId: string;
  // Treść zaszyfrowana lokalnie (double protection)
  encryptedContent: string;
  timestamp: number;
  delivered: boolean;
  read: boolean;
}

// ─── Inicjalizacja DB ────────────────────────────────────────

async function openKeyDB(): Promise<IDBPDatabase> {
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      // Klucze tożsamości
      if (!db.objectStoreNames.contains('identity')) {
        db.createObjectStore('identity', { keyPath: 'id' });
      }

      // Stany sesji ratchet
      if (!db.objectStoreNames.contains('sessions')) {
        const sessionStore = db.createObjectStore('sessions', { keyPath: 'sessionId' });
        sessionStore.createIndex('updatedAt', 'updatedAt');
      }

      // Lokalne wiadomości
      if (!db.objectStoreNames.contains('messages')) {
        const msgStore = db.createObjectStore('messages', { keyPath: 'id' });
        msgStore.createIndex('conversationId', 'conversationId');
        msgStore.createIndex('timestamp', 'timestamp');
      }
    },
  });
}

// ─── Master Key derivation ────────────────────────────────────

/**
 * Derive Master Key z PINu użytkownika.
 * Używamy PBKDF2-SHA256 (WebCrypto) z salt per-device.
 *
 * W produkcji: zastąpić Argon2id WASM dla lepszej ochrony GPU attacks
 */
async function deriveMasterKey(pin: string, saltBase64: string): Promise<CryptoKey> {
  const salt = base64ToBytes(saltBase64);
  const pinBytes = new TextEncoder().encode(pin);

  const baseKey = await crypto.subtle.importKey('raw', pinBytes.buffer as ArrayBuffer, 'PBKDF2', false, ['deriveKey']);

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations: 600000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    true,   // Eksportowalny (potrzebny do przechowania w pamięci jako bytes)
    ['encrypt', 'decrypt']
  );
}

/** Exportuj raw key bytes z CryptoKey */
async function exportKeyBytes(cryptoKey: CryptoKey): Promise<Uint8Array> {
  const raw = await crypto.subtle.exportKey('raw', cryptoKey);
  return new Uint8Array(raw);
}

// ─── KeyStore API ─────────────────────────────────────────────

export class KeyStore {
  private db: IDBPDatabase | null = null;
  private masterKeyBytes: Uint8Array | null = null;
  private saltBase64: string;

  constructor() {
    // Salt przechowywany w localStorage (nie wrażliwy — publiczny)
    const existing = localStorage.getItem('securechat_salt');
    if (existing) {
      this.saltBase64 = existing;
    } else {
      const salt = crypto.getRandomValues(new Uint8Array(32));
      this.saltBase64 = bytesToBase64(salt);
      localStorage.setItem('securechat_salt', this.saltBase64);
    }
  }

  async init(): Promise<void> {
    this.db = await openKeyDB();
  }

  /** Unlock store z PINem użytkownika */
  async unlock(pin: string): Promise<void> {
    const cryptoKey = await deriveMasterKey(pin, this.saltBase64);
    this.masterKeyBytes = await exportKeyBytes(cryptoKey);
  }

  /** Lock store — usuń master key z pamięci */
  lock(): void {
    if (this.masterKeyBytes) {
      this.masterKeyBytes.fill(0);
      this.masterKeyBytes = null;
    }
  }

  get isUnlocked(): boolean {
    return this.masterKeyBytes !== null;
  }

  private requireUnlocked(): Uint8Array {
    if (!this.masterKeyBytes) throw new Error('KeyStore is locked');
    return this.masterKeyBytes;
  }

  private requireDB(): IDBPDatabase {
    if (!this.db) throw new Error('KeyStore not initialized');
    return this.db;
  }

  // ── Tożsamość ──────────────────────────────────────────────

  /** Zapisz key bundle (zaszyfrowany master key) */
  async saveIdentity(bundle: LocalKeyBundle): Promise<void> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const serialized = JSON.stringify({
      identityKeyPair: {
        privateKey: bytesToBase64(bundle.identity.identityKeyPair.privateKey),
        publicKey: bytesToBase64(bundle.identity.identityKeyPair.publicKey),
      },
      signingKeyPair: {
        privateKey: bytesToBase64(bundle.identity.signingKeyPair.privateKey),
        publicKey: bytesToBase64(bundle.identity.signingKeyPair.publicKey),
      },
      signedPreKey: {
        privateKey: bytesToBase64(bundle.signedPreKey.keyPair.privateKey),
        publicKey: bytesToBase64(bundle.signedPreKey.keyPair.publicKey),
        keyId: bundle.signedPreKey.keyId,
        signature: bytesToBase64(bundle.signedPreKey.signature),
      },
      oneTimePreKeys: bundle.oneTimePreKeys.map((opk) => ({
        privateKey: bytesToBase64(opk.keyPair.privateKey),
        publicKey: bytesToBase64(opk.keyPair.publicKey),
        keyId: opk.keyId,
      })),
    });

    const plaintext = new TextEncoder().encode(serialized);
    const encrypted = await aesGcmEncrypt(mk, plaintext);

    const record: StoredIdentity = {
      id: 'local',
      encryptedBundle: bytesToBase64(encrypted),
      publicKeyBundle: {
        identityKeyPub: bytesToBase64(bundle.identity.identityKeyPair.publicKey),
        signingKeyPub: bytesToBase64(bundle.identity.signingKeyPair.publicKey),
        signedPreKeyPub: bytesToBase64(bundle.signedPreKey.keyPair.publicKey),
        signedPreKeyId: bundle.signedPreKey.keyId,
        signedPreKeySig: bytesToBase64(bundle.signedPreKey.signature),
      },
      createdAt: Date.now(),
    };

    await db.put('identity', record);
  }

  /** Załaduj key bundle */
  async loadIdentity(): Promise<LocalKeyBundle | null> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const record = await db.get('identity', 'local') as StoredIdentity | undefined;
    if (!record) return null;

    const encrypted = base64ToBytes(record.encryptedBundle);
    const decrypted = await aesGcmDecrypt(mk, encrypted);
    const raw = JSON.parse(new TextDecoder().decode(decrypted));

    return {
      identity: {
        identityKeyPair: {
          privateKey: base64ToBytes(raw.identityKeyPair.privateKey),
          publicKey: base64ToBytes(raw.identityKeyPair.publicKey),
        },
        signingKeyPair: {
          privateKey: base64ToBytes(raw.signingKeyPair.privateKey),
          publicKey: base64ToBytes(raw.signingKeyPair.publicKey),
        },
      },
      signedPreKey: {
        keyPair: {
          privateKey: base64ToBytes(raw.signedPreKey.privateKey),
          publicKey: base64ToBytes(raw.signedPreKey.publicKey),
        },
        keyId: raw.signedPreKey.keyId,
        signature: base64ToBytes(raw.signedPreKey.signature),
      },
      oneTimePreKeys: raw.oneTimePreKeys.map((opk: { privateKey: string; publicKey: string; keyId: number }) => ({
        keyPair: {
          privateKey: base64ToBytes(opk.privateKey),
          publicKey: base64ToBytes(opk.publicKey),
        },
        keyId: opk.keyId,
      })),
    };
  }

  /** Sprawdź czy tożsamość istnieje */
  async hasIdentity(): Promise<boolean> {
    const db = this.requireDB();
    const record = await db.get('identity', 'local');
    return record !== undefined;
  }

  // ── Sesje ratchet ──────────────────────────────────────────

  /** Zapisz stan sesji (zaszyfrowany) */
  async saveSession(sessionId: string, state: RatchetState): Promise<void> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const serialized = new TextEncoder().encode(
      JSON.stringify(serializeRatchetState(state))
    );
    const encrypted = await aesGcmEncrypt(mk, serialized);

    const record: StoredSession = {
      sessionId,
      encryptedState: bytesToBase64(encrypted),
      updatedAt: Date.now(),
    };

    await db.put('sessions', record);
  }

  /** Załaduj stan sesji */
  async loadSession(sessionId: string): Promise<RatchetState | null> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const record = await db.get('sessions', sessionId) as StoredSession | undefined;
    if (!record) return null;

    const encrypted = base64ToBytes(record.encryptedState);
    const decrypted = await aesGcmDecrypt(mk, encrypted);
    const raw = JSON.parse(new TextDecoder().decode(decrypted));

    return deserializeRatchetState(raw);
  }

  // ── Wiadomości ─────────────────────────────────────────────

  /** Zapisz wiadomość lokalnie (zaszyfrowaną) */
  async saveMessage(
    id: string,
    conversationId: string,
    senderId: string,
    plaintext: string,
    timestamp: number
  ): Promise<void> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const content = new TextEncoder().encode(plaintext);
    const encrypted = await aesGcmEncrypt(mk, content);

    const record: StoredMessage = {
      id,
      conversationId,
      senderId,
      encryptedContent: bytesToBase64(encrypted),
      timestamp,
      delivered: false,
      read: false,
    };

    await db.put('messages', record);
  }

  /** Załaduj wiadomości z konwersacji */
  async loadMessages(
    conversationId: string,
    limit = 50
  ): Promise<Array<{ id: string; senderId: string; content: string; timestamp: number; read: boolean }>> {
    const mk = this.requireUnlocked();
    const db = this.requireDB();

    const records = await db.getAllFromIndex(
      'messages',
      'conversationId',
      conversationId
    ) as StoredMessage[];

    const sorted = records
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);

    const decrypted = await Promise.all(
      sorted.map(async (r) => {
        const encrypted = base64ToBytes(r.encryptedContent);
        const plain = await aesGcmDecrypt(mk, encrypted);
        return {
          id: r.id,
          senderId: r.senderId,
          content: new TextDecoder().decode(plain),
          timestamp: r.timestamp,
          read: r.read,
        };
      })
    );

    return decrypted.reverse();
  }
}

// Singleton
export const keyStore = new KeyStore();
