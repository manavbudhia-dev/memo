// Record with the phone's own microphone (for people without a pendant).
// Lives at the top of the app so recording keeps going when you switch tabs or lock the screen
// (Android shows a "Recording audio" notification while it runs).
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  AudioModule, RecordingOptions, requestNotificationPermissionsAsync, setAudioModeAsync, useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { enqueueExisting, uploadPending } from './uploads';

// Speech: 16 kHz mono AAC, about 14 MB per hour.
const SPEECH: RecordingOptions = {
  extension: '.m4a',
  sampleRate: 16000,
  numberOfChannels: 1,
  bitRate: 32000,
  isMeteringEnabled: true,
  directory: 'document',
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: 'aac ', audioQuality: 96, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  web: { mimeType: 'audio/webm', bitsPerSecond: 32000 },
} as RecordingOptions;

type Ctx = {
  recording: boolean;
  durationMs: number;
  level: number;          // 0..1 for the level bars
  error: string;
  start: (meta?: { title?: string; workspace?: string }) => Promise<void>;
  stop: () => Promise<void>;
};
const PhoneRecorderContext = createContext<Ctx | null>(null);

export function PhoneRecorderProvider({ children }: { children: React.ReactNode }) {
  const recorder = useAudioRecorder(SPEECH);
  const st = useAudioRecorderState(recorder, 200);
  const [error, setError] = useState('');
  const meta = useRef<{ title?: string; workspace?: string; startedAt: number }>({ startedAt: 0 });

  useEffect(() => {
    setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true, playsInSilentMode: true }).catch(() => {});
  }, []);

  const start = async (m: { title?: string; workspace?: string } = {}) => {
    setError('');
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) {
      setError('Microphone ki permission chahiye. Phone Settings → Apps → Memo → Permissions → Microphone allow karo.');
      return;
    }
    await requestNotificationPermissionsAsync().catch(() => {});
    await setAudioModeAsync({ allowsRecording: true, allowsBackgroundRecording: true, playsInSilentMode: true });
    meta.current = { ...m, startedAt: Date.now() };
    await recorder.prepareToRecordAsync();
    recorder.record();
  };

  const stop = async () => {
    await recorder.stop();
    const uri = recorder.uri;
    const took = Date.now() - meta.current.startedAt;
    if (!uri) return;
    if (took < 2000) {
      setError('Recording bahut chhoti thi, isliye save nahi ki.');
      return;
    }
    enqueueExisting(uri, { source: 'phone', title: meta.current.title, workspace: meta.current.workspace, recordedAt: Math.floor(meta.current.startedAt / 1000) });
    uploadPending();
  };

  // metering is in dB (about -60 quiet .. 0 loud)
  const level = st.metering == null ? 0 : Math.max(0, Math.min(1, (st.metering + 60) / 60));
  return (
    <PhoneRecorderContext.Provider value={{ recording: st.isRecording, durationMs: st.durationMillis, level, error, start, stop }}>
      {children}
    </PhoneRecorderContext.Provider>
  );
}

export function usePhoneRecorder(): Ctx {
  const c = useContext(PhoneRecorderContext);
  if (!c) throw new Error('PhoneRecorderProvider missing');
  return c;
}
