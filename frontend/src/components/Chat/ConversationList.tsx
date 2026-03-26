import { useNavigate } from 'react-router-dom';
import { useChatStore, type Conversation } from '../../store/chatStore.js';

interface Props {
  searchQuery: string;
}

export default function ConversationList({ searchQuery }: Props) {
  const conversations = useChatStore((s) => s.conversations);
  const setActive = useChatStore((s) => s.setActiveConversation);
  const navigate = useNavigate();

  const filtered = conversations.filter((c) =>
    c.username.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleSelect = (conv: Conversation) => {
    setActive(conv.id);
    navigate(`/chat/${conv.id}`);
  };

  if (filtered.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-gray-500 text-sm p-8 text-center">
        {searchQuery ? 'Brak wyników' : 'Brak konwersacji\nRozpocznij nową rozmowę'}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto messages-scroll">
      {filtered.map((conv) => (
        <ConversationItem key={conv.id} conv={conv} onSelect={handleSelect} />
      ))}
    </div>
  );
}

function ConversationItem({
  conv,
  onSelect,
}: {
  conv: Conversation;
  onSelect: (c: Conversation) => void;
}) {
  const initials = conv.username.slice(0, 2).toUpperCase();

  return (
    <button
      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-surface-raised/50 active:bg-surface-raised transition-colors text-left"
      onClick={() => onSelect(conv)}
    >
      {/* Avatar */}
      <div className="relative shrink-0">
        <div className="w-12 h-12 rounded-full bg-surface-overlay flex items-center justify-center text-white font-semibold">
          {initials}
        </div>
        {conv.isOnline && (
          <div className="absolute bottom-0 right-0 w-3 h-3 bg-online rounded-full border-2 border-surface" />
        )}
      </div>

      {/* Info */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between">
          <span className="text-white font-medium truncate">{conv.username}</span>
          {conv.lastMessageAt && (
            <span className="text-gray-500 text-xs shrink-0 ml-2">
              {formatTime(conv.lastMessageAt)}
            </span>
          )}
        </div>
        <div className="flex items-center justify-between mt-0.5">
          <span className="text-gray-400 text-sm truncate">
            {conv.lastMessage ?? 'Brak wiadomości'}
          </span>
          {conv.unreadCount > 0 && (
            <span className="ml-2 bg-accent text-white text-xs font-bold w-5 h-5 rounded-full flex items-center justify-center shrink-0">
              {conv.unreadCount > 9 ? '9+' : conv.unreadCount}
            </span>
          )}
        </div>
      </div>
    </button>
  );
}

function formatTime(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();

  if (isToday) {
    return date.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit' });
}
