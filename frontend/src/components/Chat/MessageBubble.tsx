import type { Message } from '../../store/chatStore.js';

interface Props {
  message: Message;
  showAvatar: boolean;
  username: string;
}

export default function MessageBubble({ message, showAvatar, username }: Props) {
  const timeStr = new Date(message.timestamp).toLocaleTimeString('pl-PL', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (message.isOwn) {
    return (
      <div className="flex flex-col items-end gap-0.5">
        <div className="message-bubble-own">
          <p className="text-sm leading-relaxed break-words">{message.content}</p>
        </div>
        <div className="flex items-center gap-1 px-1">
          <span className="text-gray-500 text-xs">{timeStr}</span>
          {/* Tick dostarczenia */}
          <DeliveryStatus delivered={message.delivered} read={message.read} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-end gap-2">
      {/* Avatar (tylko przy pierwszej wiadomości z rzędu) */}
      <div className={`w-7 h-7 shrink-0 ${showAvatar ? '' : 'invisible'}`}>
        <div className="w-7 h-7 rounded-full bg-surface-overlay flex items-center justify-center text-white text-xs font-semibold">
          {username.slice(0, 1).toUpperCase()}
        </div>
      </div>

      <div className="flex flex-col gap-0.5">
        <div className="message-bubble-other">
          <p className="text-sm leading-relaxed break-words">{message.content}</p>
        </div>
        <span className="text-gray-500 text-xs px-1">{timeStr}</span>
      </div>
    </div>
  );
}

function DeliveryStatus({ delivered, read }: { delivered: boolean; read: boolean }) {
  if (read) {
    // Dwa niebieskie ticki
    return (
      <svg className="w-4 h-4 text-blue-400" fill="currentColor" viewBox="0 0 20 20">
        <path d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" />
      </svg>
    );
  }
  if (delivered) {
    // Dwa szare ticki
    return (
      <svg className="w-4 h-4 text-gray-500" fill="currentColor" viewBox="0 0 20 20">
        <path d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" />
      </svg>
    );
  }
  // Jeden tick
  return (
    <svg className="w-4 h-4 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
    </svg>
  );
}
