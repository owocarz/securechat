import { create } from 'zustand';

export type CallStatus = 'idle' | 'ringing' | 'connecting' | 'active' | 'ended';

interface CallState {
  status: CallStatus;
  callId: string | null;
  remoteUserId: string | null;
  remoteUsername: string | null;
  isIncoming: boolean;
  isMuted: boolean;
  isSpeakerOn: boolean;
  duration: number;      // sekundy
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;

  setStatus: (status: CallStatus) => void;
  initCall: (callId: string, remoteUserId: string, remoteUsername: string, incoming: boolean) => void;
  endCall: () => void;
  toggleMute: () => void;
  toggleSpeaker: () => void;
  setStreams: (local: MediaStream | null, remote: MediaStream | null) => void;
  incrementDuration: () => void;
}

export const useCallStore = create<CallState>((set) => ({
  status: 'idle',
  callId: null,
  remoteUserId: null,
  remoteUsername: null,
  isIncoming: false,
  isMuted: false,
  isSpeakerOn: false,
  duration: 0,
  localStream: null,
  remoteStream: null,

  setStatus: (status) => set({ status }),

  initCall: (callId, remoteUserId, remoteUsername, isIncoming) =>
    set({ callId, remoteUserId, remoteUsername, isIncoming, status: isIncoming ? 'ringing' : 'connecting' }),

  endCall: () =>
    set({
      status: 'idle',
      callId: null,
      remoteUserId: null,
      remoteUsername: null,
      isIncoming: false,
      isMuted: false,
      duration: 0,
      localStream: null,
      remoteStream: null,
    }),

  toggleMute: () => set((state) => ({ isMuted: !state.isMuted })),
  toggleSpeaker: () => set((state) => ({ isSpeakerOn: !state.isSpeakerOn })),

  setStreams: (localStream, remoteStream) => set({ localStream, remoteStream }),

  incrementDuration: () => set((state) => ({ duration: state.duration + 1 })),
}));
