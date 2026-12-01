import React, { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { isAutoSyncOn, setAutoSync } from '../background';
import { Icon } from '../icons';
import { pendant, PendantState } from '../pendant';
import { api, DEFAULT_SERVER, loadSettings, saveSettings, Settings } from '../api';
import { signOut } from '../auth';
import { friendly } from '../errors';
import { ago, resetSync, syncNow, useSync } from '../sync';
import { BackLink, Banner, Button, Card, H1, IconBadge, Muted, colors, styles } from '../ui';

/** Account + help for everyone; server/API details are tucked under "Technical details". */
export default function SettingsScreen({ onBack }: { onBack?: () => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [url, setUrl] = useState('');
  const [key, setKey] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tech, setTech] = useState(false);
  const sync = useSync();
  const [pd, setPd] = useState<PendantState>(pendant.state);
  const [auto, setAuto] = useState(false);
  useEffect(() => pendant.subscribe(setPd), []);
  useEffect(() => { isAutoSyncOn().then(setAuto); }, []);

  useEffect(() => {
    loadSettings().then((x) => {
      setS(x);
      setUrl(x.serverUrl);
      setKey(x.apiKey);
      setTech(!x.token); // opened from the welcome screen: show the technical part straight away
    });
  }, []);

  const logout = async () => {
    setBusy(true);
    await signOut();
    resetSync();
    setBusy(false);
  };

  const saveKey = async () => {
    setBusy(true);
    setStatus(null);
    try {
      await saveSettings({ serverUrl: url || DEFAULT_SERVER, apiKey: key });
      await api.health();
      await api.meetings();
      await syncNow();
      setStatus({ ok: true, text: 'Server se jud gaya' });
    } catch (e) {
      setStatus({ ok: false, text: friendly(e) });
    } finally {
      setS(await loadSettings());
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
      {onBack && <BackLink onPress={onBack} />}
      <H1>Settings</H1>

      {s?.token && s.user && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {s.user.picture ? (
              <Image source={{ uri: s.user.picture }} style={{ width: 56, height: 56, borderRadius: 28, marginRight: 14 }} accessibilityIgnoresInvertColors />
            ) : (
              <Text style={{ fontSize: 40, marginRight: 14 }}>👤</Text>
            )}
            <View style={{ flex: 1 }}>
              <Text style={styles.h2}>{s.user.name}</Text>
              <Muted>{s.user.email}</Muted>
            </View>
          </View>
          <Button title="Logout karo" kind="secondary" onPress={logout} loading={busy} />
        </Card>
      )}

      {s?.token && (
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <IconBadge name="rec" size={44} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={styles.h3}>Pendant</Text>
              <Muted>{pd.saved ? `${pd.saved.name}${pd.connected ? ' · juda hai' : ''}` : 'Abhi koi pendant nahi joda. Record → Pendant se → "Pendant jodo".'}</Muted>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.body, { fontWeight: '700' }]}>Background sync</Text>
              <Muted>Har 3 minute mein pendant se recordings le aata hai.</Muted>
            </View>
            <Switch value={auto} disabled={!pd.saved} onValueChange={async (v) => { setAuto(v); await setAutoSync(v); }} trackColor={{ true: colors.p, false: colors.line2 }} thumbColor="#fff" />
          </View>
          {!!pd.saved && <Button title="Pendant bhool jao" kind="secondary" icon="x" onPress={() => pendant.forget()} />}
        </Card>
      )}

      <Card>
        <Text style={styles.h2}>🔠 Text bada karna hai?</Text>
        <Muted>Phone ki Settings → Display → Font size mein jaakar font bada karo. Memo ka text bhi bada ho jayega.</Muted>
      </Card>

      <Card>
        <Text style={styles.h2}>🙋 Madad</Text>
        <Muted>
          • Pendant nahi jud raha? Pendant charge karo, Bluetooth on karo, button dabake on karo.{'\n'}
          • Pehli baar PIN maange to firmware wala 6 digit PIN daalo.{'\n'}
          • Notes nahi aaye? Internet check karo; recording phone mein safe rehti hai.{'\n'}
          • Login nahi ho raha? Memo set up karne wale se apna email add karwao.
        </Muted>
      </Card>

      <Pressable onPress={() => setTech(!tech)} style={{ paddingVertical: 14 }} accessibilityRole="button" accessibilityState={{ expanded: tech }}>
        <Text style={[styles.body, { fontWeight: '700' }]}>{tech ? '▾' : '▸'}  Technical details</Text>
      </Pressable>

      {tech && (
        <>
          <Card>
            <Text style={styles.h2}>Assistant</Text>
            {sync.ai ? (
              <Muted>
                {sync.ai.ready ? `On · ${sync.ai.model}` : 'Off'}
                {'\n'}Dashboard ke Settings page se badlo. Phone apne aap le leta hai.
              </Muted>
            ) : (
              <Muted>Abhi tak sync nahi hua.</Muted>
            )}
            <Muted>
              Last sync: {ago(sync.lastSync)}
              {sync.error ? `  ·  ${sync.error}` : ''}
            </Muted>
            <Button title={sync.syncing ? 'Sync ho raha hai...' : 'Abhi sync karo'} kind="secondary" onPress={() => syncNow()} disabled={!s?.token && !s?.apiKey} />
          </Card>

          <Card>
            <Text style={styles.h2}>Server</Text>
            <TextInput
              style={styles.input}
              value={url}
              onChangeText={setUrl}
              onEndEditing={() => saveSettings({ serverUrl: url || DEFAULT_SERVER })}
              placeholder={DEFAULT_SERVER}
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Server address"
            />
            <Text style={[styles.muted, { marginTop: 14 }]}>API key se login (Google ke bina, testing ke liye)</Text>
            <TextInput style={styles.input} value={key} onChangeText={setKey} placeholder="API_KEY" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="API key" />
            <Button title="Save & test" kind="secondary" onPress={saveKey} loading={busy} />
            {status && <Banner kind={status.ok ? 'ok' : 'error'}>{status.text}</Banner>}
          </Card>
        </>
      )}
    </ScrollView>
  );
}
