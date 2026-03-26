import { useState } from 'react';
import { Routes, Route } from 'react-router-dom';
import ConversationList from './ConversationList.js';
import ChatWindow from './ChatWindow.js';
import { useChatStore } from '../../store/chatStore.js';

export default function ChatLayout() {
  const [searchQuery, setSearchQuery] = useState('');
  const activeConversationId = useChatStore((s) => s.activeConversationId);

  return (
    <div className="h-full flex bg-surface">
      {/* Na desktop: sidebar + main. Na mobile: albo lista albo okno czatu */}
      <div className={`
        w-full md:w-80 md:flex-shrink-0
        flex flex-col border-r border-white/5
        ${activeConversationId ? 'hidden md:flex' : 'flex'}
      `}>
        {/* Header */}
        <div className="px-4 pt-safe-top pb-3 pt-4 bg-surface-raised border-b border-white/5">
          <div className="flex items-center justify-between mb-3">
            <h1 className="text-xl font-bold text-white">Wiadomości</h1>
            <NewChatButton />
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

      {/* Okno czatu */}
      <div className={`
        flex-1 flex flex-col
        ${!activeConversationId ? 'hidden md:flex' : 'flex'}
      `}>
        <Routes>
          <Route path="/" element={<EmptyState />} />
          <Route path="/chat/:conversationId" element={<ChatWindow />} />
        </Routes>
      </div>
    </div>
  );
}

function NewChatButton() {
  return (
    <button className="btn-icon w-9 h-9" aria-label="Nowa rozmowa">
      <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
      </svg>
    </button>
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
