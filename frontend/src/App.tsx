import { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/authStore.js';
import { keyStore } from './crypto/keyStore.js';
import { wsService } from './services/websocket.js';
import { webRTCService } from './services/webrtc.js';
import { wsService as ws } from './services/websocket.js';
import { useCallStore } from './store/callStore.js';

import AuthPage from './components/Auth/AuthPage.js';
import ChatLayout from './components/Chat/ChatLayout.js';
import IncomingCallModal from './components/VoiceCall/IncomingCallModal.js';
import ActiveCallScreen from './components/VoiceCall/ActiveCallScreen.js';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  return isAuthenticated ? <>{children}</> : <Navigate to="/auth" replace />;
}

export default function App() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const callStatus = useCallStore((s) => s.status);

  useEffect(() => {
    // Inicjalizuj KeyStore przy starcie
    keyStore.init().catch(console.error);
  }, []);

  useEffect(() => {
    if (isAuthenticated) {
      wsService.connect();

      // Subskrybuj sygnały WebRTC
      const unsubSignal = ws.on('signal', (data) => {
        void webRTCService.handleSignal(data as Parameters<typeof webRTCService.handleSignal>[0]);
      });

      return () => {
        unsubSignal();
        wsService.disconnect();
      };
    }
  }, [isAuthenticated]);

  return (
    <div className="h-full flex flex-col">
      <Routes>
        <Route path="/auth" element={<AuthPage />} />
        <Route
          path="/*"
          element={
            <ProtectedRoute>
              <ChatLayout />
            </ProtectedRoute>
          }
        />
      </Routes>

      {/* Modals globalne */}
      {callStatus === 'ringing' && <IncomingCallModal />}
      {(callStatus === 'active' || callStatus === 'connecting') && <ActiveCallScreen />}
    </div>
  );
}
