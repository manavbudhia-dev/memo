import React, { useState } from 'react';
import { Text, TextInput } from 'react-native';
import { api } from '../api';
import { friendly } from '../errors';
import { BackLink, Banner, Button, Card, H1, Page, Sub, colors, styles } from '../ui';

export default function NoteScreen({ onBack, onSaved }: { onBack: () => void; onSaved: (id: number) => void }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr('');
    try {
      const r = await api.addNote(text.trim(), title.trim());
      onSaved(r.id);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page>
      <BackLink onPress={onBack} />
      <H1>Add a note</H1>
      <Sub>Kuch bhi likho ya paste karo. AI zaroori baatein aur kaam nikaal dega.</Sub>
      <Card>
        <Text style={[styles.body, { fontWeight: '700' }]}>Title (optional)</Text>
        <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="jaise: Client proposal ke ideas" placeholderTextColor={colors.muted2} maxLength={120} />
        <Text style={[styles.body, { fontWeight: '700', marginTop: 16 }]}>Note</Text>
        <TextInput style={[styles.input, { minHeight: 220, textAlignVertical: 'top' }]} value={text} onChangeText={setText} multiline placeholder="Likhna shuru karo…" placeholderTextColor={colors.muted2} />
        <Button title="Save note" icon="check" onPress={save} loading={busy} disabled={!text.trim()} />
      </Card>
      {!!err && <Banner kind="error">{err}</Banner>}
    </Page>
  );
}
