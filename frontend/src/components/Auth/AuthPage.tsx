import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { keyStore } from '../../crypto/keyStore.js';
import { generateLocalKeyBundle, serializeKeyBundleForUpload } from '../../crypto/x3dh.js';

type Step = 'phone' | 'pin' | 'username';

export default function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [username, setUsername] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);

  const handlePhoneSubmit = () => {
    if (!phone.match(/^\+[1-9]\d{7,14}$/)) {
      setError('Podaj numer w formacie +48XXXXXXXXX');
      return;
    }
    setError('');
    setStep('pin');
  };

  const handlePinSubmit = () => {
    if (pin.length !== 6 || !/^\d+$/.test(pin)) {
      setError('PIN musi mieć 6 cyfr');
      return;
    }
    setError('');
    if (mode === 'register') {
      setStep('username');
    } else {
      void handleLogin();
    }
  };

  const hashPin = async (pinValue: string): Promise<string> => {
    const data = new TextEncoder().encode(pinValue);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  };

  const handleLogin = async () => {
    setLoading(true);
    setError('');
    try {
      const pinHash = await hashPin(pin);

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pinHash, deviceFingerprint: navigator.userAgent }),
      });

      if (!res.ok) {
        const data = await res.json() as { error: string };
        setError(data.error ?? 'Błąd logowania');
        return;
      }

      const data = await res.json() as { token: string; userId: string; username: string };

      // Odblokuj KeyStore
      await keyStore.init();
      await keyStore.unlock(pin);

      setAuth(data.token, data.userId, data.username);
      navigate('/');
    } catch {
      setError('Błąd połączenia z serwerem');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async () => {
    if (username.length < 3) {
      setError('Nazwa użytkownika musi mieć min. 3 znaki');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const pinHash = await hashPin(pin);

      // Rejestracja użytkownika
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, username, pinHash }),
      });

      if (!res.ok) {
        const data = await res.json() as { error: string };
        setError(data.error ?? 'Błąd rejestracji');
        return;
      }

      const { userId } = await res.json() as { userId: string };

      // Login po rejestracji
      const loginRes = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone, pinHash, deviceFingerprint: navigator.userAgent }),
      });

      if (!loginRes.ok) {
        const loginErr = await loginRes.json() as { error: string };
        setError('Login po rejestracji: ' + (loginErr.error ?? loginRes.status));
        return;
      }

      const loginData = await loginRes.json() as { token: string; userId: string; username: string };

      // Inicjalizuj KeyStore i generuj klucze
      await keyStore.init();
      await keyStore.unlock(pin);

      const localBundle = generateLocalKeyBundle(100);
      await keyStore.saveIdentity(localBundle);

      // Wyślij klucze publiczne do serwera
      const keyBundle = serializeKeyBundleForUpload(localBundle);
      const keysRes = await fetch('/api/keys/bundle', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginData.token}`,
        },
        body: JSON.stringify(keyBundle),
      });
      if (!keysRes.ok) {
        const keysErr = await keysRes.json() as { error: string };
        setError('Upload kluczy: ' + (keysErr.error ?? keysRes.status));
        return;
      }

      void userId;
      setAuth(loginData.token, loginData.userId, loginData.username);
      navigate('/');
    } catch (err) {
      setError('Błąd: ' + String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex flex-col items-center justify-center px-6 safe-top safe-bottom bg-surface">
      {/* Logo */}
      <div className="mb-10 text-center">
        <div className="w-20 h-20 rounded-3xl bg-accent mx-auto mb-4 flex items-center justify-center">
          <svg className="w-10 h-10 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
              d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <h1 className="text-2xl font-bold text-white">SecureChat</h1>
        <p className="text-gray-400 text-sm mt-1">Szyfrowanie end-to-end</p>
      </div>

      {/* Tabs */}
      <div className="flex bg-surface-raised rounded-2xl p-1 mb-8 w-full max-w-xs">
        <button
          onClick={() => { setMode('login'); setStep('phone'); setError(''); }}
          className={`flex-1 py-2 rounded-xl text-sm font-medium transition-colors ${
            mode === 'login' ? 'bg-accent text-white' : 'text-gray-400'
          }`}
        >
          Logowanie
        </button>
        <button
          onClick={() => { setMode('register'); setStep('phone'); setError(''); }}
          className={`flex-1 py-2 rounded-xl text-sm font-medium transition-colors ${
            mode === 'register' ? 'bg-accent text-white' : 'text-gray-400'
          }`}
        >
          Rejestracja
        </button>
      </div>

      <div className="w-full max-w-xs space-y-4">
        {/* Krok 1: Numer telefonu */}
        {step === 'phone' && (
          <>
            <div>
              <label className="text-gray-400 text-xs mb-2 block">Numer telefonu</label>
              <input
                type="tel"
                className="input-field"
                placeholder="+48XXXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handlePhoneSubmit()}
                autoComplete="tel"
              />
            </div>
            <button className="btn-primary w-full" onClick={handlePhoneSubmit}>
              Dalej
            </button>
          </>
        )}

        {/* Krok 2: PIN */}
        {step === 'pin' && (
          <>
            <div>
              <label className="text-gray-400 text-xs mb-2 block">
                {mode === 'register' ? 'Utwórz PIN (6 cyfr)' : 'Podaj PIN'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                className="input-field text-center text-2xl tracking-widest"
                placeholder="• • • • • •"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                onKeyDown={(e) => e.key === 'Enter' && handlePinSubmit()}
                autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              />
              <p className="text-gray-500 text-xs mt-2 text-center">
                PIN szyfruje Twoje klucze lokalnie
              </p>
            </div>
            <div className="flex gap-3">
              <button
                className="flex-1 py-3 rounded-2xl border border-gray-700 text-gray-400"
                onClick={() => setStep('phone')}
              >
                Wróć
              </button>
              <button
                className="btn-primary flex-1"
                onClick={handlePinSubmit}
                disabled={loading}
              >
                {mode === 'login' ? (loading ? 'Logowanie...' : 'Zaloguj') : 'Dalej'}
              </button>
            </div>
          </>
        )}

        {/* Krok 3: Nazwa użytkownika (tylko rejestracja) */}
        {step === 'username' && mode === 'register' && (
          <>
            <div>
              <label className="text-gray-400 text-xs mb-2 block">Nazwa użytkownika</label>
              <input
                type="text"
                className="input-field"
                placeholder="np. jan_kowalski"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9_.-]/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && void handleRegister()}
                autoComplete="username"
              />
              <p className="text-gray-500 text-xs mt-2">
                Inni użytkownicy będą Cię szukać po nazwie
              </p>
            </div>
            <div className="flex gap-3">
              <button
                className="flex-1 py-3 rounded-2xl border border-gray-700 text-gray-400"
                onClick={() => setStep('pin')}
              >
                Wróć
              </button>
              <button
                className="btn-primary flex-1"
                onClick={() => void handleRegister()}
                disabled={loading}
              >
                {loading ? 'Tworzenie...' : 'Zarejestruj'}
              </button>
            </div>
          </>
        )}

        {/* Błąd */}
        {error && (
          <div className="bg-red-900/30 border border-red-500/30 rounded-2xl p-3 text-red-400 text-sm text-center">
            {error}
          </div>
        )}

        {/* Info bezpieczeństwo */}
        <div className="flex items-center gap-2 text-gray-500 text-xs pt-4">
          <svg className="w-4 h-4 text-green-400 shrink-0" fill="currentColor" viewBox="0 0 20 20">
            <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm11.541 3.708a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
          </svg>
          <span>Twoje klucze prywatne nigdy nie opuszczają urządzenia</span>
        </div>
      </div>
    </div>
  );
}
