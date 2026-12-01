import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { signInWithGoogle } from '../auth';
import { friendly } from '../errors';
import { Icon } from '../icons';
import { syncNow } from '../sync';
import { uploadPending } from '../uploads';
import { Banner, Button, IconBadge, Muted, colors, styles } from '../ui';

/** First screen for anyone who isn't signed in: one big Google button. */
export default function WelcomeScreen({ onAdvanced }: { onAdvanced: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function login() {
    setBusy(true);
    setErr('');
    try {
      const u = await signInWithGoogle();
      if (u) { syncNow(); uploadPending(); }
    } catch (e) {
      const msg = friendly(e);
      setErr(/not on the team|not allowed|403/i.test(msg) ? 'Ye Google account abhi team mein nahi hai. Memo set up karne wale se apna email add karwao.' : msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 24, justifyContent: 'center' }}>
      <View style={{ alignItems: 'center', marginBottom: 30 }}>
        <View style={{ width: 84, height: 84, borderRadius: 24, backgroundColor: '#111018', alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: '#fff', fontSize: 44, fontWeight: '800' }}>M</Text>
        </View>
        <Text style={{ fontSize: 40, fontWeight: '800', color: colors.text, marginTop: 16 }} accessibilityRole="header">Memo</Text>
        <Text style={[styles.body, { textAlign: 'center', marginTop: 6, color: colors.muted }]}>Aapki meetings ke notes, apne aap.</Text>
      </View>
      <View style={[styles.card, { marginBottom: 24 }]}>
        {[
          ['mic', 'Pendant ya phone se meeting record karo'],
          ['note', 'Notes aur karne wale kaam khud ban jaate hain'],
          ['sparkles', 'Kuch bhi poochho: "client ne kya bola tha?"'],
        ].map(([i, t]) => (
          <View key={t} style={{ flexDirection: 'row', alignItems: 'center', marginVertical: 8 }}>
            <IconBadge name={i} size={44} />
            <Text style={[styles.body, { flex: 1, marginLeft: 14 }]}>{t}</Text>
          </View>
        ))}
      </View>
      {!!err && <Banner kind="error">{err}</Banner>}
      <Button title="Google se login karo" onPress={login} loading={busy} />
      <Muted style={{ textAlign: 'center', marginTop: 12 }}>Sirf team mein add kiye gaye Google accounts login kar sakte hain.</Muted>
      <Pressable onPress={onAdvanced} style={{ marginTop: 28, alignSelf: 'center', padding: 8, flexDirection: 'row', alignItems: 'center' }} accessibilityRole="button">
        <Icon name="settings" size={16} color={colors.muted} />
        <Text style={[styles.muted, { textDecorationLine: 'underline', marginLeft: 6 }]}>Advanced settings</Text>
      </Pressable>
    </ScrollView>
  );
}
