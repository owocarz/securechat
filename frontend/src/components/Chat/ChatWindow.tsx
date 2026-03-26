import { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useChatStore } from '../../store/chatStore.js';
import { useAuthStore } from '../../store/authStore.js';
import { useCallStore } from '../../store/callStore.js';
import { encryptAndSend } from '../../services/e2ee.js';
import { webRTCService } from '../../services/webrtc.js';
import { wsService } from '../../services/websocket.js';
import MessageBubble from './MessageBubble.js';

export default function ChatWindow() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const userId = useAuthStore((s) => s.userId);
  const messages = useChatStore((s) =>
    conversationId ? (s.messages[conversationId] ?? []) : []
  );
  const conversation = useChatStore((s) =>
    s.conversations.find((c) => c.id === conversationId)
  );
  const markRead = useChatStore((s) => s.markRead);
  const isTyping = useChatStore((s) =>
    conversationId ? (s.typingUsers[conversationId] ?? false) : false
  );

  // Scroll do końca przy nowych wiadomościach
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  // Oznacz jako przeczytane
  useEffect(() => {
    if (conversationId) markRead(conversationId);
  }, [conversationId, markRead, messages.length]);

  // Typing indicator
  const sendTyping = useCallback(() => {
    if (conversationId) {
      wsService.send('typing', { conversationId });
    }
  }, [conversationId]);

  const handleSend = async () => {
    const text = input.trim();
    if (!text || sending || !conversationId || !conversation || !userId) return;

    setInput('');
    setSending(true);

    // Dodaj wiadomość optymistycznie
    const optimisticId = crypto.randomUUID();
    useChatStore.getState().addMessage(conversationId, {
      id: optimisticId,
      conversationId,
      senderId: userId,
      content: text,
      timestamp: Date.now(),
      delivered: false,
      read: false,
      isOwn: true,
    });

    try {
      // Wyślij zaszyfrowaną wiadomość (E2EE)
      const [recipientUserId] = conversation.participants.filter((p) => p !== userId);
      if (!recipientUserId) throw new Error('No recipient');

      await encryptAndSend(recipientUserId, recipientUserId, text);
    } catch (err) {
      console.error('Failed to send message:', err);
      // TODO: oznacz wiadomość jako błąd
    } finally {
      setSending(false);
    }
  };

  const handleCall = async () => {
    if (!conversation) return;
    const [remoteUserId] = conversation.participants.filter((p) => p !== userId);
    if (!remoteUserId) return;

    await webRTCService.startCall(remoteUserId, conversation.username);
  };

  const handleBack = () => {
    useChatStore.getState().setActiveConversation(null);
    navigate('/');
  };

  if (!conversationId || !conversation) {
    return <div className="flex-1 flex items-center justify-center text-gray-500">Nie znaleziono konwersacji</div>;
  }

  return (
    <div className="flex-1 flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 bg-surface-raised border-b border-white/5 safe-top">
        <button
          className="md:hidden btn-icon w-8 h-8"
          onClick={handleBack}
          aria-label="Wróć"
        >
          <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        {/* Avatar + info */}
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className="relative">
            <div className="w-10 h-10 rounded-full bg-surface-overlay flex items-center justify-center text-white font-semibold text-sm">
              {conversation.username.slice(0, 2).toUpperCase()}
            </div>
            {conversation.isOnline && (
              <div className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-online rounded-full border-2 border-surface-raised" />
            )}
          </div>
          <div>
            <p className="text-white font-medium text-sm">{conversation.username}</p>
            <p className="text-gray-400 text-xs">
              {isTyping ? (
                <span className="text-accent">pisze...</span>
              ) : conversation.isOnline ? (
                'online'
              ) : (
                'offline'
              )}
            </p>
          </div>
        </div>

        {/* Akcje */}
        <button
          className="btn-icon w-9 h-9"
          onClick={() => void handleCall()}
          aria-label="Połączenie głosowe"
        >
          <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
          </svg>
        </button>
      </div>

      {/* Wiadomości */}
      <div className="flex-1 messages-scroll px-4 py-4 space-y-1">
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <div className="w-12 h-12 rounded-full bg-surface-raised flex items-center justify-center mb-3">
              <svg className="w-6 h-6 text-accent" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm11.541 3.708a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
              </svg>
            </div>
            <p className="text-gray-400 text-sm">Wiadomości są szyfrowane end-to-end</p>
            <p className="text-gray-600 text-xs mt-1">Rozpocznij rozmowę</p>
          </div>
        )}

        {messages.map((msg, i) => (
          <MessageBubble
            key={msg.id}
            message={msg}
            showAvatar={!msg.isOwn && (i === 0 || messages[i - 1]?.isOwn)}
            username={conversation.username}
          />
        ))}

        {isTyping && (
          <div className="flex items-end gap-2">
            <TypingIndicator />
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="flex items-end gap-2 px-4 py-3 bg-surface-raised border-t border-white/5 safe-bottom">
        <div className="flex-1">
          <textarea
            className="input-field resize-none min-h-[44px] max-h-32 py-2.5"
            placeholder="Wiadomość..."
            value={input}
            rows={1}
            onChange={(e) => {
              setInput(e.target.value);
              // Auto-resize
              e.target.style.height = 'auto';
              e.target.style.height = `${e.target.scrollHeight}px`;
              sendTyping();
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
          />
        </div>
        <button
          className="w-11 h-11 rounded-full bg-accent flex items-center justify-center shrink-0 active:scale-90 transition-transform disabled:opacity-50"
          onClick={() => void handleSend()}
          disabled={sending || !input.trim()}
          aria-label="Wyślij"
        >
          <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
          </svg>
        </button>
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="message-bubble-other flex items-center gap-1 py-3 px-4">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="w-2 h-2 rounded-full bg-gray-400 animate-bounce"
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </div>
  );
}
