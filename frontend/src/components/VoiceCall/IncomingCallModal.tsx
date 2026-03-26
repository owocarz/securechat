import { useCallStore } from '../../store/callStore.js';
import { webRTCService } from '../../services/webrtc.js';

export default function IncomingCallModal() {
  const { remoteUsername, callId } = useCallStore();

  const handleAnswer = () => {
    if (!callId) return;
    // webRTCService.answerCall(...) zostanie wywołane przez handler sygnałów
    useCallStore.getState().setStatus('connecting');
  };

  const handleDecline = () => {
    webRTCService.hangup();
  };

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-end justify-center pb-safe">
      <div className="bg-surface-raised rounded-t-3xl w-full max-w-sm p-8 animate-in slide-in-from-bottom">
        {/* Avatar */}
        <div className="flex flex-col items-center mb-8">
          <div className="w-24 h-24 rounded-full bg-accent/20 border-4 border-accent flex items-center justify-center mb-4 animate-pulse">
            <span className="text-3xl font-bold text-white">
              {remoteUsername?.slice(0, 2).toUpperCase() ?? '??'}
            </span>
          </div>
          <p className="text-gray-400 text-sm mb-1">Połączenie przychodzące</p>
          <h2 className="text-white text-2xl font-bold">{remoteUsername}</h2>
        </div>

        {/* Przyciski */}
        <div className="flex items-center justify-around">
          {/* Odrzuć */}
          <div className="flex flex-col items-center gap-2">
            <button
              className="w-16 h-16 rounded-full bg-red-500 flex items-center justify-center active:scale-90 transition-transform"
              onClick={handleDecline}
              aria-label="Odrzuć"
            >
              <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M16 8l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M5 3a2 2 0 00-2 2v1c0 8.284 6.716 15 15 15h1a2 2 0 002-2v-3.28a1 1 0 00-.684-.948l-4.493-1.498a1 1 0 00-1.21.502l-1.13 2.257a11.042 11.042 0 01-5.516-5.517l2.257-1.128a1 1 0 00.502-1.21L9.228 3.683A1 1 0 008.279 3H5z" />
              </svg>
            </button>
            <span className="text-gray-400 text-sm">Odrzuć</span>
          </div>

          {/* Odbierz */}
          <div className="flex flex-col items-center gap-2">
            <button
              className="w-16 h-16 rounded-full bg-green-500 flex items-center justify-center active:scale-90 transition-transform"
              onClick={handleAnswer}
              aria-label="Odbierz"
            >
              <svg className="w-7 h-7 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
            </button>
            <span className="text-gray-400 text-sm">Odbierz</span>
          </div>
        </div>
      </div>
    </div>
  );
}
