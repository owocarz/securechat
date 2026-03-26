/**
 * WEBSOCKET SERVICE
 *
 * Zarządza połączeniem WebSocket z serwerem.
 * Obsługuje:
 *   - Automatyczne reconnect z exponential backoff
 *   - Dispatch incoming messages do odpowiednich handlerów
 *   - Typing indicators
 *   - Presence (online/offline)
 */

import { useAuthStore } from '../store/authStore.js';
import { useChatStore } from '../store/chatStore.js';
import { useCallStore } from '../store/callStore.js';
import { decryptIncomingMessage } from './e2ee.js';

type WSEventHandler = (data: unknown) => void;

class WebSocketService {
  private ws: WebSocket | null = null;
  private reconnectDelay = 1000;
  private maxReconnectDelay = 30000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingInterval: ReturnType<typeof setInterval> | null = null;
  private handlers: Map<string, WSEventHandler[]> = new Map();
  private isIntentionallyClosed = false;

  connect(): void {
    const { token } = useAuthStore.getState();
    if (!token) return;

    const wsUrl = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws/connect?token=${encodeURIComponent(token)}`;

    this.ws = new WebSocket(wsUrl);

    this.ws.onopen = () => {
      console.log('[WS] Connected');
      this.reconnectDelay = 1000;
      this.startPing();
      this.emit('connected', {});
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as { channel: string; data: unknown; type?: string };
        this.handleMessage(msg);
      } catch {
        // Ignoruj nieznane wiadomości
      }
    };

    this.ws.onerror = (err) => {
      console.error('[WS] Error', err);
    };

    this.ws.onclose = (event) => {
      this.stopPing();
      this.emit('disconnected', {});
      console.log('[WS] Disconnected', event.code, event.reason);

      if (!this.isIntentionallyClosed) {
        this.scheduleReconnect();
      }
    };
  }

  private handleMessage(msg: { channel: string; data: unknown; type?: string }): void {
    // Pong (keepalive)
    if (msg.type === 'pong') return;

    switch (msg.channel) {
      case 'msg': {
        // Zaszyfrowana wiadomość — odszyfruj i zapisz
        void this.handleIncomingMessage(msg.data as IncomingEncryptedMessage);
        break;
      }
      case 'signal': {
        // Sygnał WebRTC
        this.emit('signal', msg.data);
        break;
      }
      case 'typing': {
        const { conversationId, userId } = msg.data as { conversationId: string; userId: string };
        useChatStore.getState().setTyping(conversationId, true);
        // Wyczyść po 3 sekundach
        setTimeout(() => {
          void userId;
          useChatStore.getState().setTyping(conversationId, false);
        }, 3000);
        break;
      }
      case 'presence': {
        const { userId, online } = msg.data as { userId: string; online: boolean };
        useChatStore.getState().setOnlineStatus(userId, online);
        break;
      }
    }
  }

  private async handleIncomingMessage(data: IncomingEncryptedMessage): Promise<void> {
    try {
      const decrypted = await decryptIncomingMessage(data);
      if (!decrypted) return;

      useChatStore.getState().addMessage(decrypted.conversationId, {
        id: decrypted.id,
        conversationId: decrypted.conversationId,
        senderId: decrypted.senderId,
        content: decrypted.plaintext,
        timestamp: decrypted.timestamp,
        delivered: true,
        read: false,
        isOwn: false,
      });
    } catch (err) {
      console.error('[WS] Failed to decrypt incoming message', err);
    }
  }

  disconnect(): void {
    this.isIntentionallyClosed = true;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.ws?.close(1000, 'User logout');
    this.ws = null;
  }

  send(type: string, payload: unknown): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type, payload }));
    }
  }

  on(event: string, handler: WSEventHandler): () => void {
    if (!this.handlers.has(event)) {
      this.handlers.set(event, []);
    }
    this.handlers.get(event)!.push(handler);

    // Zwróć funkcję unsubscribe
    return () => {
      const handlers = this.handlers.get(event);
      if (handlers) {
        const idx = handlers.indexOf(handler);
        if (idx !== -1) handlers.splice(idx, 1);
      }
    };
  }

  private emit(event: string, data: unknown): void {
    this.handlers.get(event)?.forEach((h) => h(data));
  }

  private startPing(): void {
    this.pingInterval = setInterval(() => {
      this.send('ping', {});
    }, 25000);
  }

  private stopPing(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
  }

  private scheduleReconnect(): void {
    this.reconnectTimer = setTimeout(() => {
      console.log(`[WS] Reconnecting in ${this.reconnectDelay}ms...`);
      this.connect();
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
    }, this.reconnectDelay);
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

interface IncomingEncryptedMessage {
  messageId: string;
  senderId: string;
  messageType: number;
  ciphertext: string;
  senderEphemeralKeyPub?: string;
  messageIndex: number;
  timestamp: number;
}

export const wsService = new WebSocketService();
