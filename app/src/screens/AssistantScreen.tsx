import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { api, ChatTurn } from '../api';
import { friendly } from '../errors';
import { Icon } from '../icons';
import { requestSync, useSync } from '../sync';
import { Banner, Button, IconBadge, colors, styles } from '../ui';

type Msg = { from: 'me' | 'ai'; text: string; error?: boolean };

const TRY: [string, string][] = [['chat', 'Pichhli meeting mein kya decide hua?'], ['todo', 'Is hafte mujhe kya kya karna hai?'], ['layers', 'Kisi ne price ya budget bataya tha?']];
const POPULAR: [string, string, string][] = [
  ['target', 'Key decisions', 'Haal ki meetings mein kaun se faisle hue?'],
  ['bolt', 'Action items', 'Mere saare pending kaam batao.'],
  ['users', 'Who said what', 'Pichhli meeting mein kisne kya kaha?'],
  ['calendar', 'Next steps', 'Aage kya karna hai?'],
  ['chart', 'Summary', 'Pichhli meeting ka 5 point mein summary do.'],
];

export default function AssistantScreen({ meetingId, onClearScope }: { meetingId?: number | null; onClearScope?: () => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [scopeTitle, setScopeTitle] = useState('');
  const scroll = useRef<any>(null);
  const sync = useSync();

  useEffect(() => { requestSync(); }, []);
  useEffect(() => {
    if (meetingId) api.meeting(meetingId).then((m) => setScopeTitle(m.title || 'Ye meeting')).catch(() => setScopeTitle('Ye meeting'));
    else setScopeTitle('');
  }, [meetingId]);

  const off = !!sync.ai && !sync.ai.ready;

  async function send(text = q) {
    const question = text.trim();
    if (!question || busy) return;
    setQ('');
    const history: ChatTurn[] = msgs.filter((m) => !m.error).slice(-12).map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', content: m.text }));
    setMsgs((m) => [...m, { from: 'me', text: question }]);
    setBusy(true);
    try {
      const r = await api.ask(question, history, meetingId);
      setMsgs((m) => [...m, { from: 'ai', text: r.answer }]);
    } catch (e) {
      setMsgs((m) => [...m, { from: 'ai', text: 'Maaf kijiye, jawab nahi de paya. ' + friendly(e), error: true }]);
      requestSync(true);
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 100);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 18, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
          <Icon name="sparkles" size={22} color={colors.p} />
          <Text style={{ fontSize: 17, fontWeight: '700', marginLeft: 8, color: colors.text }}>Ask AI</Text>
          {!!msgs.length && (
            <Pressable onPress={() => setMsgs([])} hitSlop={12} style={{ marginLeft: 'auto' }} accessibilityRole="button">
              <Text style={{ color: colors.pInk, fontWeight: '600', fontSize: 15 }}>Naya sawaal</Text>
            </Pressable>
          )}
        </View>
        <Text style={[styles.h1, { fontSize: 28 }]} accessibilityRole="header">Apni meetings se jawab pao</Text>
        <Text style={styles.sub}>Meetings, notes, faisle ya kaam, kuch bhi poochho.</Text>

        {off && <Banner kind="peach">Assistant abhi on nahi hai. Memo set up karne wale se dashboard par on karwao.</Banner>}
        {!!scopeTitle && (
          <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', backgroundColor: colors.pSoft, borderRadius: 999, paddingVertical: 6, paddingLeft: 12, paddingRight: 6, marginBottom: 12 }}>
            <Icon name="clip" size={16} color={colors.pInk} />
            <Text style={{ color: colors.pInk, fontWeight: '600', marginHorizontal: 6, maxWidth: 220 }} numberOfLines={1}>{scopeTitle}</Text>
            <Pressable onPress={onClearScope} hitSlop={10} accessibilityRole="button" accessibilityLabel="Saari meetings ke baare mein poochho"><Icon name="x" size={18} color={colors.pInk} /></Pressable>
          </View>
        )}

        {!msgs.length ? (
          <>
            <Text style={[styles.h2, { marginBottom: 10 }]}>Try karo</Text>
            {TRY.map(([icon, text]) => (
              <Pressable key={text} onPress={() => send(text)} disabled={off} accessibilityRole="button"
                style={({ pressed }) => [styles.card, { flexDirection: 'row', alignItems: 'center', opacity: pressed || off ? 0.6 : 1 }]}>
                <IconBadge name={icon} square size={46} />
                <Text style={[styles.body, { flex: 1, marginHorizontal: 12, fontWeight: '600' }]}>{text}</Text>
                <Icon name="arrow" size={20} color={colors.pInk} />
              </Pressable>
            ))}
          </>
        ) : (
          msgs.map((m, i) => (
            <View key={i} style={{ alignSelf: m.from === 'me' ? 'flex-end' : 'flex-start', backgroundColor: m.from === 'me' ? colors.p : colors.card, borderRadius: 20,
              borderBottomRightRadius: m.from === 'me' ? 6 : 20, borderBottomLeftRadius: m.from === 'me' ? 20 : 6, padding: 14, marginTop: 12, maxWidth: '88%', borderWidth: m.from === 'me' ? 0 : 1, borderColor: colors.line }}>
              <Text style={{ color: m.from === 'me' ? '#fff' : colors.text, fontSize: 17, lineHeight: 25 }} selectable>{m.text}</Text>
            </View>
          ))
        )}
        {busy && <Text style={[styles.muted, { marginTop: 12 }]}>Soch raha hun…</Text>}

        {!msgs.length && (
          <>
            <Text style={[styles.h2, { marginTop: 18, marginBottom: 10 }]}>Popular sawaal</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {POPULAR.map(([icon, label, question]) => (
                <Pressable key={label} onPress={() => send(question)} disabled={off} accessibilityRole="button"
                  style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, marginRight: 8, marginBottom: 8, opacity: off ? 0.6 : 1 }}>
                  <Icon name={icon} size={18} color={colors.p} />
                  <Text style={{ marginLeft: 8, fontSize: 15, fontWeight: '600', color: colors.text }}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
      </ScrollView>
      <View style={{ padding: 14, borderTopWidth: 1, borderColor: colors.line, backgroundColor: colors.bg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderColor: '#BBAAFB', borderRadius: 18, backgroundColor: '#fff', paddingLeft: 16, paddingRight: 6 }}>
          <TextInput style={{ flex: 1, fontSize: 17, paddingVertical: 14, color: colors.text }} value={q} onChangeText={setQ} placeholder="Apna sawaal likho…" placeholderTextColor={colors.muted2}
            onSubmitEditing={() => send()} returnKeyType="send" accessibilityLabel="Apna sawaal" editable={!off} />
          <Button title="Ask" icon="sparkles" onPress={() => send()} disabled={!q.trim() || off} loading={busy} style={{ marginTop: 0, minHeight: 46, paddingVertical: 8, paddingHorizontal: 16 }} />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}
