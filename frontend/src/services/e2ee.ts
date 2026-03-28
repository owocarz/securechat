/**
 * E2EE SERVICE — Integracja X3DH + Double Ratchet
 *
 * Orkiestruje szyfrowanie/deszyfrowanie wiadomości:
 *   1. Inicjalizacja sesji X3DH (pierwsze wiadomości)
 *   2. Kontynuacja sesji Double Ratchet (kolejne wiadomości)
 *   3. Zapis stanu sesji do KeyStore (IndexedDB)
 */

import { keyStore } from '../crypto/keyStore.js';
import {
  x3dhSenderInit,
  x3dhReceiverInit,
  deserializeRemoteBundle,
} from '../crypto/x3dh.js';
import {
  ratchetInitSender,
  ratchetInitReceiver,
  ratchetEncrypt,
  ratchetDecrypt,
  type RatchetHeader,
  type EncryptedMessage,
} from '../crypto/doubleRatchet.js';
import { base64ToBytes, bytesToBase64 } from '../crypto/primitives.js';
import { useAuthStore } from '../store/authStore.js';

const API = '/api';

// ─── Wysyłanie wiadomości ─────────────────────────────────────

export async function encryptAndSend(
  recipientUserId: string,
  recipientDeviceId: string,
  plaintext: string
): Promise<void> {
  const { token, userId } = useAuthStore.getState();
  if (!token || !userId) throw new Error('Not authenticated');

  const localBundle = await keyStore.loadIdentity();
  if (!localBundle) throw new Error('No local key bundle');

  // Session key uses userId (not deviceId) for consistency with receiver side
  const sessionId = `${userId}:${recipientUserId}`;

  let session = await keyStore.loadSession(sessionId);
  let messageType: number;
  let senderEphemeralKeyPub: string | undefined;
  let senderIdentityKeyPub: string | undefined;

  const plaintextBytes = new TextEncoder().encode(plaintext);

  if (!session) {
    // Nowa sesja — X3DH inicjalizacja
    const bundleResponse = await fetch(`${API}/keys/bundle/${recipientUserId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!bundleResponse.ok) throw new Error('Failed to fetch key bundle');
    const bundleData = await bundleResponse.json() as {
      devices: Array<{
        deviceId: string;
        registrationId: number;
        identityKeyPub: string;
        signingKeyPub: string;
        signedPreKey: { keyId: number; publicKey: string; signature: string };
        oneTimePreKey?: { keyId: number; publicKey: string };
      }>;
    };

    const deviceBundle = bundleData.devices.find((d) => d.deviceId === recipientDeviceId)
      ?? bundleData.devices[0];
    if (!deviceBundle) throw new Error('Device bundle not found');

    const remoteBundle = deserializeRemoteBundle({
      userId: recipientUserId,
      deviceId: deviceBundle.deviceId,
      registrationId: deviceBundle.registrationId,
      identityKeyPub: deviceBundle.identityKeyPub,
      signingKeyPub: deviceBundle.signingKeyPub,
      signedPreKey: deviceBundle.signedPreKey,
      oneTimePreKey: deviceBundle.oneTimePreKey,
    });

    const x3dhResult = x3dhSenderInit(localBundle, remoteBundle);

    session = ratchetInitSender(
      x3dhResult.masterSecret,
      remoteBundle.signedPreKey.publicKey
    );

    messageType = 1; // PreKeyMessage
    senderEphemeralKeyPub = bytesToBase64(x3dhResult.ephemeralKeyPub);
    senderIdentityKeyPub = bytesToBase64(localBundle.identity.identityKeyPair.publicKey);

    x3dhResult.masterSecret.fill(0);
  } else {
    messageType = 3; // WhisperMessage
  }

  const associatedData = new TextEncoder().encode(`${userId}:${recipientUserId}`);

  const { state: newSession, message } = await ratchetEncrypt(session, plaintextBytes, associatedData);

  const payload = {
    recipientId: recipientUserId,
    recipientDeviceId,
    messageType,
    ciphertext: message.ciphertext,
    senderEphemeralKeyPub,
    senderIdentityKeyPub,
    ratchetHeader: message.header,
    messageIndex: message.header.n,
  };

  const response = await fetch(`${API}/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(err.error ?? 'Failed to send message');
  }

  await keyStore.saveSession(sessionId, newSession);
}

// ─── Odbieranie wiadomości ─────────────────────────────────────

export interface DecryptedMessage {
  id: string;
  conversationId: string;
  senderId: string;
  plaintext: string;
  timestamp: number;
}

export async function decryptIncomingMessage(data: {
  messageId: string;
  senderId: string;
  messageType: number;
  ciphertext: string;
  senderEphemeralKeyPub?: string | null;
  senderIdentityKeyPub?: string | null;
  ratchetHeader: RatchetHeader;
  messageIndex: number;
  timestamp: number;
}): Promise<DecryptedMessage | null> {
  const { userId } = useAuthStore.getState();
  if (!userId) return null;

  const localBundle = await keyStore.loadIdentity();
  if (!localBundle) return null;

  // Session key: receiver side uses senderId (userId of sender)
  const sessionId = `${userId}:${data.senderId}`;
  let session = await keyStore.loadSession(sessionId);

  if (!session && data.messageType === 1) {
    // PreKeyMessage — X3DH inicjalizacja po stronie odbiorcy
    if (!data.senderEphemeralKeyPub || !data.senderIdentityKeyPub) return null;

    const senderIKPub = base64ToBytes(data.senderIdentityKeyPub);
    const senderEKPub = base64ToBytes(data.senderEphemeralKeyPub);

    const x3dhResult = x3dhReceiverInit(
      localBundle,
      senderIKPub,
      senderEKPub,
      null
    );

    session = ratchetInitReceiver(
      x3dhResult.masterSecret,
      localBundle.signedPreKey.keyPair
    );

    x3dhResult.masterSecret.fill(0);
  }

  if (!session) return null;

  const encryptedMessage: EncryptedMessage = {
    header: data.ratchetHeader,
    ciphertext: data.ciphertext,
  };

  const associatedData = new TextEncoder().encode(`${data.senderId}:${userId}`);

  try {
    const { state: newSession, plaintext } = await ratchetDecrypt(
      session,
      encryptedMessage,
      associatedData
    );

    await keyStore.saveSession(sessionId, newSession);

    const conversationId = [userId, data.senderId].sort().join(':');

    return {
      id: data.messageId,
      conversationId,
      senderId: data.senderId,
      plaintext: new TextDecoder().decode(plaintext),
      timestamp: data.timestamp,
    };
  } catch (err) {
    console.error('[E2EE] Decrypt failed:', err);
    return null;
  }
}
