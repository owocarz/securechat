import { create } from 'zustand';

export interface Message {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;       // Odszyfrowana treść (tylko w pamięci)
  timestamp: number;
  delivered: boolean;
  read: boolean;
  isOwn: boolean;
}

export interface Conversation {
  id: string;              // sorted join of two userIds: "userA:userB"
  participants: string[];
  recipientUserId: string;
  recipientDeviceId: string;
  username: string;
  lastMessage: string | null;
  lastMessageAt: number | null;
  unreadCount: number;
  isOnline: boolean;
}

interface ChatState {
  conversations: Conversation[];
  messages: Record<string, Message[]>;
  activeConversationId: string | null;
  typingUsers: Record<string, boolean>;

  upsertConversation: (conv: Conversation) => void;
  setConversations: (convs: Conversation[]) => void;
  addMessage: (conversationId: string, message: Message) => void;
  setMessages: (conversationId: string, messages: Message[]) => void;
  setActiveConversation: (id: string | null) => void;
  markRead: (conversationId: string) => void;
  setTyping: (conversationId: string, isTyping: boolean) => void;
  setOnlineStatus: (userId: string, online: boolean) => void;
}

export const useChatStore = create<ChatState>((set) => ({
  conversations: [],
  messages: {},
  activeConversationId: null,
  typingUsers: {},

  upsertConversation: (conv) =>
    set((state) => {
      const exists = state.conversations.some((c) => c.id === conv.id);
      return {
        conversations: exists
          ? state.conversations.map((c) => (c.id === conv.id ? { ...c, ...conv } : c))
          : [conv, ...state.conversations],
      };
    }),

  setConversations: (conversations) => set({ conversations }),

  addMessage: (conversationId, message) =>
    set((state) => ({
      messages: {
        ...state.messages,
        [conversationId]: [...(state.messages[conversationId] ?? []), message],
      },
      conversations: state.conversations.map((c) =>
        c.id === conversationId
          ? {
              ...c,
              lastMessage: message.content,
              lastMessageAt: message.timestamp,
              unreadCount: message.isOwn ? c.unreadCount : c.unreadCount + 1,
            }
          : c
      ),
    })),

  setMessages: (conversationId, messages) =>
    set((state) => ({
      messages: { ...state.messages, [conversationId]: messages },
    })),

  setActiveConversation: (id) => set({ activeConversationId: id }),

  markRead: (conversationId) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.id === conversationId ? { ...c, unreadCount: 0 } : c
      ),
    })),

  setTyping: (conversationId, isTyping) =>
    set((state) => ({
      typingUsers: { ...state.typingUsers, [conversationId]: isTyping },
    })),

  setOnlineStatus: (userId, online) =>
    set((state) => ({
      conversations: state.conversations.map((c) =>
        c.participants.includes(userId) ? { ...c, isOnline: online } : c
      ),
    })),
}));
