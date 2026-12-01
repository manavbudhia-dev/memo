import React, { useEffect, useState } from 'react';
import { Pressable, Switch, Text, TextInput, View } from 'react-native';
import { isAutoSyncOn, setAutoSync } from '../background';
import { BigRecordButton, LevelBars, ProgressBar, fmtDuration } from '../components';
import { Icon } from '../icons';
import { pendant, PendantState } from '../pendant';
import { usePhoneRecorder } from '../phoneRecorder';
import { subscribeUploads, uploadPending } from '../uploads';
import { Banner, Button, Card, H1, IconBadge, Page, Pills, Sub, colors, styles } from '../ui';

function useUploads() {
  const [u, setU] = useState({ pending: 0, uploading: false, message: '' });
  useEffect(() => subscribeUploads(setU), []);
  return u;
}

function UploadStatus() {
  const u = useUploads();
  if (!u.pending && !u.message) return null;
  return (
    <Banner kind={u.message.startsWith('✓') ? 'ok' : 'info'} icon="upload" busy={u.uploading}
      action={u.pending && !u.uploading ? { title: 'Abhi bhejo', onPress: () => uploadPending() } : undefined}>
      {u.pending ? `${u.pending} recording server par jaani baaki ${u.pending > 1 ? 'hain' : 'hai'} (phone mein safe hai). ${u.message.startsWith('✓') ? '' : u.message}` : u.message.replace(/^✓ /, '')}
    </Banner>
  );
}

// ---------------------------------------------------------------- phone microphone
function PhoneMode() {
  const rec = usePhoneRecorder();
  const [title, setTitle] = useState('');
  return (
    <>
      <Card style={{ alignItems: 'stretch' }}>
        <Text style={{ fontSize: 46, fontWeight: '800', color: rec.recording ? colors.red : colors.text, textAlign: 'center', fontVariant: ['tabular-nums'] }}
          accessibilityLabel={rec.recording ? `Recording chal rahi hai, ${fmtDuration(rec.durationMs)}` : 'Recording band hai'}>
          {rec.recording ? '● ' : ''}{fmtDuration(rec.durationMs)}
        </Text>
        <LevelBars level={rec.level} active={rec.recording} />
        <BigRecordButton recording={rec.recording} onPress={() => (rec.recording ? rec.stop() : rec.start({ title: title.trim() }))} />
        <Text style={[styles.muted, { textAlign: 'center' }]}>
          {rec.recording ? 'Recording chal rahi hai. Screen band kar sakte ho, dusri app khol sakte ho.' : 'Phone ko table par beech mein rakho. Meeting khatam ho to STOP dabao.'}
        </Text>
        {!rec.recording && (
          <>
            <Text style={[styles.muted, { marginTop: 16, fontWeight: '600', color: colors.ink2 }]}>Naam (optional)</Text>
            <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="jaise: Rahul ke saath call" placeholderTextColor={colors.muted2} maxLength={120} accessibilityLabel="Recording ka naam" />
          </>
        )}
      </Card>
      {!!rec.error && <Banner kind="error">{rec.error}</Banner>}
    </>
  );
}

// ---------------------------------------------------------------- pendant
function PendantMode() {
  const [st, setSt] = useState<PendantState>(pendant.state);
  const [auto, setAuto] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => pendant.subscribe(setSt), []);
  useEffect(() => { isAutoSyncOn().then(setAuto); }, []);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const s = st.status;
  const busy = st.scanning || st.connecting;
  const syncPct = st.sync && st.sync.totalBytes ? st.sync.bytes / st.sync.totalBytes : 0;

  return (
    <>
      {(st.bluetooth === 'off' || st.bluetooth === 'denied') && (
        <Banner kind="error" icon="info">
          {st.bluetooth === 'off' ? 'Phone ka Bluetooth band hai. Upar se swipe karke on karo.' : 'Bluetooth ki permission nahi hai. Settings → Apps → Memo → Permissions → Nearby devices.'}
        </Banner>
      )}

      <Card>
        {st.connected && s ? (
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconBadge name="rec" bg={colors.greenSoft} color={colors.green} />
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={styles.h3}>Pendant juda hai ✓</Text>
              <Text style={styles.muted}>
                Battery {s.battery}%{s.charging ? ' · charge ho raha hai' : ''}{!s.sdOk ? ' · SD card nahi mila!' : ''}
              </Text>
            </View>
          </View>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <IconBadge name="rec" />
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={styles.h3}>{st.saved ? 'Pendant door hai ya band hai' : 'Pendant juda nahi hai'}</Text>
                <Text style={styles.muted}>{st.saved ? 'Pendant ka button dabake on karo, phir neeche dabao.' : '1. Pendant on karo  2. Neeche button dabao'}</Text>
              </View>
            </View>
            <Button title={st.pairing ? 'PIN ka intezaar…' : busy ? 'Dhoondh raha hun…' : 'Pendant jodo'} icon={busy ? undefined : 'link'} loading={busy && !st.pairing} onPress={() => pendant.connect()} />
          </>
        )}
      </Card>

      {st.connected && s && (
        <Card style={{ alignItems: 'stretch' }}>
          {s.recording ? (
            <Text style={{ fontSize: 42, fontWeight: '800', color: colors.red, textAlign: 'center' }}>● {fmtDuration(s.recSeconds * 1000)}</Text>
          ) : (
            <Text style={[styles.h3, { textAlign: 'center' }]}>Pendant ka button ya ye button, dono chalenge</Text>
          )}
          <BigRecordButton recording={s.recording} disabled={!s.sdOk} onPress={() => (s.recording ? pendant.stopRecording() : pendant.startRecording()).catch(() => {})} />
          <Text style={[styles.muted, { textAlign: 'center' }]}>Recording pendant ke SD card par hoti hai. Phone door ho tab bhi chalti rahegi.</Text>
        </Card>
      )}

      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconBadge name="upload" size={44} />
          <View style={{ flex: 1, marginLeft: 14 }}>
            <Text style={styles.h3}>Sync</Text>
            <Text style={styles.muted}>
              {st.sync ? `Recording ${st.sync.index} / ${st.sync.total} aa rahi hai…` : s ? `${s.fileCount} recording pendant par` : 'Pendant se recordings phone par aur phir server par'}
            </Text>
          </View>
        </View>
        {st.sync && <ProgressBar value={syncPct} />}
        <Button title="Abhi sync karo" kind="secondary" icon="upload" disabled={!st.connected || !!st.sync} onPress={() => pendant.sync()} />
        <Pressable onPress={async () => { const v = !auto; setAuto(v); await setAutoSync(v); }} accessibilityRole="switch" accessibilityState={{ checked: auto }}
          style={{ flexDirection: 'row', alignItems: 'center', marginTop: 16 }}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[styles.body, { fontWeight: '700' }]}>Background mein apne aap sync</Text>
            <Text style={styles.muted}>App band ho tab bhi har 3 minute mein pendant check karega. Ek chhota notification dikhega.</Text>
          </View>
          <Switch value={auto} onValueChange={async (v) => { setAuto(v); await setAutoSync(v); }} trackColor={{ true: colors.p, false: colors.line2 }} thumbColor="#fff" />
        </Pressable>
      </Card>

      {!!st.message && <Banner kind={st.message.startsWith('✓') ? 'ok' : 'info'} busy={st.pairing}>{st.message.replace(/^✓ /, '')}</Banner>}
    </>
  );
}

export default function RecordScreen() {
  const phone = usePhoneRecorder();
  const [mode, setMode] = useState<'pendant' | 'phone'>(pendant.state.saved ? 'pendant' : 'phone');
  return (
    <Page>
      <H1>Record</H1>
      <Sub>Pendant se, ya isi phone ke mic se.</Sub>
      <Pills value={mode} onChange={setMode} options={[['phone', '📱  Phone se'], ['pendant', '📿  Pendant se']]} />
      {phone.recording && mode === 'pendant' && (
        <Banner icon="mic">Phone par recording chal rahi hai. Rokne ke liye "Phone se" kholo.</Banner>
      )}
      {mode === 'phone' ? <PhoneMode /> : <PendantMode />}
      <UploadStatus />
      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
        <Icon name="info" size={18} color={colors.muted} />
        <Text style={[styles.muted, { marginLeft: 8, flex: 1 }]}>Internet na ho to recording phone mein safe rehti hai aur baad mein apne aap chali jaati hai.</Text>
      </View>
    </Page>
  );
}
