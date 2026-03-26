import { useEffect } from 'react';
import { useCallStore } from '../../store/callStore.js';
import { webRTCService } from '../../services/webrtc.js';

export default function ActiveCallScreen() {
  const {
    remoteUsername,
    status,
    isMuted,
    isSpeakerOn,
    duration,
    remoteStream,
    toggleSpeaker,
  } = useCallStore();

  // Podłącz zdalny strumień audio
  useEffect(() => {
    if (!remoteStream) return;
    const audio = document.getElementById('remote-audio') as HTMLAudioElement;
    if (audio) {
      audio.srcObject = remoteStream;
      void audio.play();
    }
  }, [remoteStream]);

  const handleHangup = () => {
    webRTCService.hangup();
  };

  const handleToggleMute = () => {
    webRTCService.toggleMute();
  };

  const formatDuration = (secs: number): string => {
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = (secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  return (
    <div className="fixed inset-0 bg-surface z-50 flex flex-col items-center justify-between py-12 safe-top safe-bottom">
      {/* Ukryty element audio */}
      <audio id="remote-audio" autoPlay playsInline />

      {/* Info o rozmówcy */}
      <div className="flex flex-col items-center">
        <div className="w-28 h-28 rounded-full bg-surface-raised border-4 border-accent/50 flex items-center justify-center mb-4">
          <span className="text-4xl font-bold text-white">
            {remoteUsername?.slice(0, 2).toUpperCase() ?? '??'}
          </span>
        </div>
        <h2 className="text-white text-2xl font-bold">{remoteUsername}</h2>
        <p className="text-gray-400 text-sm mt-2">
          {status === 'connecting' ? (
            <span className="animate-pulse">Łączenie...</span>
          ) : (
            formatDuration(duration)
          )}
        </p>

        {/* Badge E2EE */}
        <div className="flex items-center gap-1.5 mt-3 bg-green-900/30 border border-green-500/30 rounded-full px-3 py-1">
          <svg className="w-3 h-3 text-green-400" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z" clipRule="evenodd" />
          </svg>
          <span className="text-green-400 text-xs font-medium">DTLS-SRTP szyfrowanie</span>
        </div>
      </div>

      {/* Kontrolki */}
      <div className="flex items-center gap-8">
        {/* Wyciszenie */}
        <div className="flex flex-col items-center gap-2">
          <button
            className={`w-14 h-14 rounded-full flex items-center justify-center active:scale-90 transition-all ${
              isMuted ? 'bg-red-500' : 'bg-surface-raised'
            }`}
            onClick={handleToggleMute}
            aria-label={isMuted ? 'Włącz mikrofon' : 'Wycisz'}
          >
            {isMuted ? (
              <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
              </svg>
            ) : (
              <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M19 11a7 7 0 01-7 7m0 0a7 7 0 01-7-7m7 7v4m0 0H8m4 0h4m-4-8a3 3 0 01-3-3V5a3 3 0 116 0v6a3 3 0 01-3 3z" />
              </svg>
            )}
          </button>
          <span className="text-gray-400 text-xs">{isMuted ? 'Wyciszony' : 'Mikrofon'}</span>
        </div>

        {/* Rozłącz — środkowy, większy */}
        <div className="flex flex-col items-center gap-2">
          <button
            className="w-20 h-20 rounded-full bg-red-500 flex items-center justify-center active:scale-90 transition-transform shadow-lg shadow-red-500/30"
            onClick={handleHangup}
            aria-label="Rozłącz"
          >
            <svg className="w-8 h-8 text-white rotate-135" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
            </svg>
          </button>
          <span className="text-gray-400 text-xs">Rozłącz</span>
        </div>

        {/* Głośnik */}
        <div className="flex flex-col items-center gap-2">
          <button
            className={`w-14 h-14 rounded-full flex items-center justify-center active:scale-90 transition-all ${
              isSpeakerOn ? 'bg-accent' : 'bg-surface-raised'
            }`}
            onClick={toggleSpeaker}
            aria-label="Głośnik"
          >
            <svg className="w-6 h-6 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M15.536 8.464a5 5 0 010 7.072M12 6v12m0-12L8 9H5v6h3l4 3V6zM18 12a6 6 0 00-6-6" />
            </svg>
          </button>
          <span className="text-gray-400 text-xs">Głośnik</span>
        </div>
      </div>
    </div>
  );
}
