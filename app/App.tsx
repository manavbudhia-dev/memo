import React, { useEffect, useState } from 'react';
import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import { BackHandler, Image, Pressable, SafeAreaView, StatusBar, Text, View } from 'react-native';
import { isSignedIn, loadSettings, onAuthChange, Settings } from './src/api';
import { resumeAutoSync } from './src/background';
import { Icon } from './src/icons';
import { PhoneRecorderProvider } from './src/phoneRecorder';
import AssistantScreen from './src/screens/AssistantScreen';
import HomeScreen from './src/screens/HomeScreen';
import MeetingDetail from './src/screens/MeetingDetail';
import MeetingsScreen from './src/screens/MeetingsScreen';
import NoteScreen from './src/screens/NoteScreen';
import RecordScreen from './src/screens/RecordScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import TasksScreen from './src/screens/TasksScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import { startAutoSync } from './src/sync';
import { colors } from './src/ui';

type Tab = 'home' | 'record' | 'meetings' | 'ask' | 'todo';
type Overlay = { kind: 'meeting'; id: number } | { kind: 'note' } | { kind: 'settings' } | null;
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'home', label: 'Home', icon: 'home' },
  { key: 'record', label: 'Record', icon: 'mic' },
  { key: 'meetings', label: 'Meetings', icon: 'meetings' },
  { key: 'ask', label: 'Ask AI', icon: 'sparkles' },
  { key: 'todo', label: 'To-do', icon: 'todo' },
];

export default function App() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [tab, setTab] = useState<Tab>('home');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [askMeeting, setAskMeeting] = useState<number | null>(null);

  useEffect(() => {
    loadSettings().then((s) => {
      setSettings(s);
      setSignedIn(isSignedIn(s));
      if (isSignedIn(s)) resumeAutoSync();
    });
    const off = onAuthChange((ok) => {
      setSignedIn(ok);
      loadSettings().then(setSettings);
      if (ok) setAdvanced(false);
    });
    const stopSync = startAutoSync();
    return () => {
      off();
      stopSync();
    };
  }, []);

  // Android back button closes the open page first
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (overlay) { setOverlay(null); return true; }
      if (tab !== 'home') { setTab('home'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [overlay, tab]);

  const openMeeting = (id: number) => setOverlay({ kind: 'meeting', id });
  const go = {
    record: () => setTab('record'),
    ask: () => { setAskMeeting(null); setTab('ask'); },
    note: () => setOverlay({ kind: 'note' }),
    meeting: openMeeting,
    meetings: () => setTab('meetings'),
    todo: () => setTab('todo'),
  };

  let screen: React.ReactNode = null;
  if (signedIn === null) screen = null;
  else if (!signedIn) screen = advanced ? <SettingsScreen onBack={() => setAdvanced(false)} /> : <WelcomeScreen onAdvanced={() => setAdvanced(true)} />;
  else if (overlay?.kind === 'meeting') screen = <MeetingDetail id={overlay.id} onBack={() => setOverlay(null)} onAsk={(id) => { setOverlay(null); setAskMeeting(id); setTab('ask'); }} />;
  else if (overlay?.kind === 'note') screen = <NoteScreen onBack={() => setOverlay(null)} onSaved={(id) => setOverlay({ kind: 'meeting', id })} />;
  else if (overlay?.kind === 'settings') screen = <SettingsScreen onBack={() => setOverlay(null)} />;
  else if (tab === 'home') screen = <HomeScreen go={go} />;
  else if (tab === 'record') screen = <RecordScreen />;
  else if (tab === 'meetings') screen = <MeetingsScreen onOpen={openMeeting} />;
  else if (tab === 'ask') screen = <AssistantScreen meetingId={askMeeting} onClearScope={() => setAskMeeting(null)} />;
  else screen = <TasksScreen onOpenMeeting={openMeeting} />;

  const user = settings?.user;
  return (
    <PhoneRecorderProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, paddingTop: StatusBar.currentHeight ?? 0 }}>
        <ExpoStatusBar style="dark" />
        {signedIn && (
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 10 }}>
            <View style={{ width: 34, height: 34, borderRadius: 9, backgroundColor: '#111018', alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 19, fontWeight: '800' }}>M</Text>
            </View>
            <Text style={{ fontSize: 21, fontWeight: '800', color: colors.text, marginLeft: 10 }}>Memo</Text>
            <Pressable onPress={() => setOverlay({ kind: 'settings' })} accessibilityRole="button" accessibilityLabel="Settings aur account" hitSlop={10}
              style={{ marginLeft: 'auto', width: 42, height: 42, borderRadius: 21, backgroundColor: colors.pSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              {user?.picture ? <Image source={{ uri: user.picture }} style={{ width: 42, height: 42 }} /> : user?.name ? <Text style={{ color: colors.pInk, fontWeight: '700', fontSize: 18 }}>{user.name[0].toUpperCase()}</Text> : <Icon name="settings" color={colors.pInk} />}
            </Pressable>
          </View>
        )}
        <View style={{ flex: 1 }}>{screen}</View>
        {signedIn && (
          <View style={{ flexDirection: 'row', borderTopWidth: 1, borderColor: colors.line, backgroundColor: '#fff', paddingBottom: 8, paddingTop: 6, paddingHorizontal: 4 }} accessibilityRole="tablist">
            {TABS.map((t) => {
              const on = tab === t.key && !overlay;
              return (
                <Pressable key={t.key} onPress={() => { setTab(t.key); setOverlay(null); if (t.key === 'ask') setAskMeeting(null); }}
                  accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t.label}
                  style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, marginHorizontal: 3, borderRadius: 14, minHeight: 58, backgroundColor: on ? colors.pSoft : 'transparent' }}>
                  <Icon name={t.icon} size={24} color={on ? colors.pInk : colors.ink2} />
                  <Text numberOfLines={1} style={{ fontSize: 12.5, marginTop: 3, color: on ? colors.pInk : colors.muted, fontWeight: on ? '800' : '600' }}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </SafeAreaView>
    </PhoneRecorderProvider>
  );
}
