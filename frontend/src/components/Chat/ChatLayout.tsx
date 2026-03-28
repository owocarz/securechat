import { useState, useRef, useEffect } from 'react';
import { Routes, Route, useNavigate } from 'react-router-dom';
import ConversationList from './ConversationList.js';
import ChatWindow from './ChatWindow.js';
import { useChatStore } from '../../store/chatStore.js';
import { useAuthStore } from '../../store/authStore.js';

export default function ChatLayout() {
  const [searchQuery, setSearchQuery] = useState('');
  const [showNewChat, setShowNewChat] = useState(false);
  const activeConversationId = useChatStore((s) => s.activeConversationId);

  return (
    <div className="h-full flex bg-surface">
      <div className={`
        w-full md:w-80 md:flex-shrink-0
        flex flex-col border-r border-white/5
        ${activeConversationId ? 'hidden md:flex' : 'flex'}
      `}>
        <div className="px-4 pt-safe-top pb-3 pt-4 bg-surface-raised border-b border-white/5">
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-xl font-bold text-white">Wiadomości</h1>
            <button
              className="btn-icon w-9 h-9"
              aria-label="Nowa rozmowa"
              onClick={() => setShowNewChat(true)}
            >
              <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
            </button>
          </div>
          <input
            type="search"
            className="input-field text-sm"
            placeholder="Szukaj konwersacji..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
        <ConversationList searchQuery={searchQuery} />
      </div>

      <div className={`
        flex-1 flex flex-col
        ${!activeConversationId ? 'hidden md:flex' : 'flex'}
      `}>
        <Routes>
          <Route path="/" element={<EmptyState />} />
          <Route path="/chat/:conversationId" element={<ChatWindow />} />
        </Routes>
      </div>

      {showNewChat && <NewConversationModal onClose={() => setShowNewChat(false)} />}
    </div>
  );
}

function NewConversationModal({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<{ id: string; username: string }>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const token = useAuthStore((s) => s.token);
  const userId = useAuthStore((s) => s.userId);
  const upsertConversation = useChatStore((s) => s.upsertConversation);
  const setActive = useChatStore((s) => s.setActiveConversation);
  const navigate = useNavigate();

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (query.length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(() => {
      setLoading(true);
      setError('');
      fetch(`/api/users/search?q=${encodeURIComponent(query)}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((r) => r.json())
        .then((data: { users?: Array<{ id: string; username: string }> }) => {
          setResults(data.users ?? []);
        })
        .catch(() => setError('Błąd wyszukiwania'))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [query, token]);

  const handleSelect = async (user: { id: string; username: string }) => {
    try {
      // Fetch device ID for this user
      const res = await fetch(`/api/users/${user.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setError('Użytkownik nie ma zarejestrowanego urządzenia');
        return;
      }
      const info = await res.json() as { id: string; username: string; deviceId: string };

      const conversationId = [userId!, info.id].sort().join(':');

      upsertConversation({
        id: conversationId,
        participants: [userId!, info.id],
        recipientUserId: info.id,
        recipientDeviceId: info.deviceId,
        username: info.username,
        lastMessage: null,
        lastMessageAt: null,
        unreadCount: 0,
        isOnline: false,
      });

      setActive(conversationId);
      navigate(`/chat/${conversationId}`);
      onClose();
    } catch {
      setError('Nie udało się rozpocząć rozmowy');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="relative w-full max-w-sm bg-surface-raised rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
          <h2 className="text-white font-semibold">Nowa rozmowa</h2>
          <button className="btn-icon w-8 h-8" onClick={onClose}>
            <svg className="w-4 h-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-4">
          <input
            ref={inputRef}
            type="text"
            className="input-field w-full"
            placeholder="Szukaj po nazwie użytkownika..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <div className="max-h-64 overflow-y-auto">
          {loading && (
            <div className="px-4 py-3 text-gray-400 text-sm text-center">Szukam...</div>
          )}
          {error && (
            <div className="px-4 py-3 text-red-400 text-sm text-center">{error}</div>
          )}
          {!loading && query.length >= 2 && results.length === 0 && !error && (
            <div className="px-4 py-3 text-gray-500 text-sm text-center">Brak wyników</div>
          )}
          {results.map((user) => (
            <button
              key={user.id}
              className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-overlay transition-colors text-left"
              onClick={() => void handleSelect(user)}
            >
              <div className="w-10 h-10 rounded-full bg-accent/20 flex items-center justify-center text-accent font-semibold text-sm shrink-0">
                {user.username.slice(0, 2).toUpperCase()}
              </div>
              <span className="text-white text-sm">{user.username}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
      <div className="w-20 h-20 rounded-full bg-surface-raised flex items-center justify-center mb-4">
        <svg className="w-10 h-10 text-gray-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
            d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
        </svg>
      </div>
      <p className="text-gray-400 text-sm">Wybierz konwersację lub zacznij nową</p>
      <p className="text-gray-600 text-xs mt-2">Wszystkie wiadomości są szyfrowane end-to-end</p>
    </div>
  );
}
