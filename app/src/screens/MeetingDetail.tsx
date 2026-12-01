import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Share, Text, View } from 'react-native';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { api, authHeaders, loadSettings, Meeting, Settings, Summary } from '../api';
import { fmtDuration } from '../components';
import { friendly } from '../errors';
import { Icon } from '../icons';
import { BackLink, Banner, Button, Card, IconBadge, Page, Tag, colors, mins, styles, when } from '../ui';

function Section({ icon, title, items }: { icon: string; title: string; items?: string[] }) {
  if (!items?.length) return null;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <IconBadge name={icon} size={36} />
        <Text style={[styles.h3, { marginLeft: 10 }]}>{title}</Text>
      </View>
      {items.map((x, i) => (
        <Text key={i} style={[styles.body, { marginTop: 6 }]}>•  {x}</Text>
      ))}
    </Card>
  );
}

const prettyDue = (d?: string) =>
  d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : d || '';
const todoLines = (s?: Summary | null) =>
  (s?.action_items || []).map((a) => [a.task, a.owner && `(${a.owner})`, (a.due_date || a.due) && `– ${prettyDue(a.due_date || a.due)} tak`].filter(Boolean).join(' '));

function asText(m: Meeting): string {
  const s = m.summary;
  const part = (t: string, a?: string[]) => (a?.length ? [`\n${t}:`, ...a.map((x) => `• ${x}`)] : []);
  return [`${m.title || 'Meeting'} (${when(m.created_at)})`, s?.summary || '', ...part('Karne wale kaam', todoLines(s)), ...part('Zaroori baatein', s?.key_points),
    ...part('Faisle', s?.decisions), ...part('Numbers aur dates', s?.numbers), '\nPoori baatcheet:', m.transcript || ''].join('\n');
}

function Player({ id, settings }: { id: number; settings: Settings }) {
  const player = useAudioPlayer({ uri: `${settings.serverUrl}/meetings/${id}/audio`, headers: authHeaders(settings) });
  const st = useAudioPlayerStatus(player);
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Pressable onPress={() => (st.playing ? player.pause() : player.play())} accessibilityRole="button" accessibilityLabel={st.playing ? 'Pause' : 'Play'}
          style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.p, alignItems: 'center', justifyContent: 'center' }}>
          {st.isBuffering && !st.playing ? <ActivityIndicator color="#fff" /> : <Icon name={st.playing ? 'stop' : 'play'} size={24} color="#fff" />}
        </Pressable>
        <View style={{ flex: 1, marginLeft: 14 }}>
          <Text style={styles.h3}>Recording suno</Text>
          <Text style={styles.muted}>{fmtDuration((st.currentTime || 0) * 1000)} / {fmtDuration((st.duration || 0) * 1000)}</Text>
        </View>
      </View>
    </Card>
  );
}

export default function MeetingDetail({ id, onBack, onAsk }: { id: number; onBack: () => void; onAsk: (id: number) => void }) {
  const [m, setM] = useState<Meeting | null>(null);
  const [err, setErr] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    loadSettings().then(setSettings);
    let alive = true;
    const load = () => api.meeting(id).then((x) => alive && setM(x)).catch((e) => alive && setErr(friendly(e)));
    load();
    const t = setInterval(() => setM((cur) => { if (cur && cur.status !== 'done' && cur.status !== 'error') load(); return cur; }), 8000);
    return () => { alive = false; clearInterval(t); };
  }, [id]);

  const del = () =>
    Alert.alert('Delete karein?', 'Recording, notes aur iske to-dos hat jayenge. Ye wapas nahi aa sakta.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => { try { await api.deleteMeeting(id); onBack(); } catch (e) { setErr(friendly(e)); } } },
    ]);

  const s = m?.summary;
  const busy = m && m.status !== 'done' && m.status !== 'error';
  return (
    <Page>
      <BackLink label="Meetings" onPress={onBack} />
      {!!err && <Banner kind="error">{err}</Banner>}
      {!m && !err && <ActivityIndicator size="large" color={colors.p} style={{ marginTop: 40 }} />}
      {m && (
        <>
          <Text style={{ fontSize: 28, fontWeight: '800', color: colors.text, marginTop: 6 }} accessibilityRole="header">
            {m.title || (busy ? (m.source === 'note' ? 'Naya note' : 'Nayi recording') : 'Meeting')}
          </Text>
          <Text style={[styles.muted, { fontSize: 16, marginTop: 4 }]}>{when(m.created_at)}{m.duration_sec ? `  ·  ${mins(m.duration_sec)}` : ''}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 12 }}>{(m.tags || []).map((t) => <Tag key={t} text={t} />)}</View>

          {busy && <Banner busy><Text style={styles.body}><Text style={{ fontWeight: '700' }}>Notes ban rahe hain.</Text> Kuch minute lagte hain. Ye page apne aap update ho jayega.</Text></Banner>}
          {m.status === 'error' && <Banner kind="error">Maaf kijiye, is recording se notes nahi ban paye. Dobara record karke dekho.</Banner>}

          {m.has_audio && settings && <Player id={m.id} settings={settings} />}
          {!!s?.summary && (
            <Card>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                <IconBadge name="note" size={36} />
                <Text style={[styles.h3, { marginLeft: 10 }]}>Short mein</Text>
              </View>
              <Text style={styles.body}>{s.summary}</Text>
            </Card>
          )}
          <Section icon="checkc" title="Karne wale kaam" items={todoLines(s)} />
          <Section icon="star" title="Zaroori baatein" items={s?.key_points} />
          <Section icon="users" title="Faisle" items={s?.decisions} />
          <Section icon="hash" title="Numbers aur dates" items={s?.numbers} />
          {m.status === 'done' && !s && <Banner>Sirf poori baatcheet hai. Short notes ke liye admin ko assistant on karna hoga.</Banner>}

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Ask AI" icon="sparkles" kind="secondary" style={{ flex: 1 }} onPress={() => onAsk(m.id)} />
            {!!m.transcript && <Button title="Share" icon="upload" style={{ flex: 1 }} onPress={() => Share.share({ message: asText(m) })} />}
          </View>
          <Text style={[styles.muted, { marginTop: 6 }]}>Share se WhatsApp, email, Claude ya ChatGPT mein bhej sakte ho.</Text>
          {!!m.transcript && <Button title={showAll ? 'Poori baatcheet chhupao' : 'Poori baatcheet dekho'} kind="secondary" onPress={() => setShowAll(!showAll)} />}
          {showAll && <Card style={{ marginTop: 14 }}><Text style={styles.body} selectable>{m.transcript}</Text></Card>}
          <Button title="Delete" icon="trash" kind="danger" onPress={del} style={{ marginTop: 24 }} />
        </>
      )}
    </Page>
  );
}
