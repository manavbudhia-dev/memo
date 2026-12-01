import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, Text, TextInput, View } from 'react-native';
import { api, MeetingRow } from '../api';
import { ListCard, MeetingItem } from '../components';
import { friendly } from '../errors';
import { Icon } from '../icons';
import { Banner, H1, Page, Pills, Sub, colors, styles } from '../ui';

export default function MeetingsScreen({ onOpen }: { onOpen: (id: number) => void }) {
  const [rows, setRows] = useState<MeetingRow[] | null>(null);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'all' | 'mine' | 'shared'>('all');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const seq = useRef(0);

  const load = useCallback(async (query: string, sc: typeof scope) => {
    const my = ++seq.current;      // ignore answers to older searches
    setLoading(true);
    try {
      const r = await api.meetings({ q: query, scope: sc, limit: 200 });
      if (my === seq.current) { setRows(r); setErr(''); }
    } catch (e) {
      if (my === seq.current) setErr(friendly(e));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, []);

  // debounce typing: search 350 ms after the last key
  useEffect(() => {
    const t = setTimeout(() => load(q.trim(), scope), q ? 350 : 0);
    return () => clearTimeout(t);
  }, [q, scope, load]);

  // refresh while notes are being made
  useEffect(() => {
    if (!rows?.some((m) => m.status !== 'done' && m.status !== 'error')) return;
    const t = setInterval(() => load(q.trim(), scope), 8000);
    return () => clearInterval(t);
  }, [rows, q, scope, load]);

  return (
    <Page refresh={<RefreshControl refreshing={loading && !!rows} onRefresh={() => load(q.trim(), scope)} />}>
      <H1>Meetings</H1>
      <Sub>Saari recordings aur notes, sabse nayi upar.</Sub>
      <View style={[styles.input, { flexDirection: 'row', alignItems: 'center', marginTop: 0, marginBottom: 12, paddingVertical: 4 }]}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput value={q} onChangeText={setQ} placeholder="Search: budget, Rahul, invoice…" placeholderTextColor={colors.muted2}
          style={{ flex: 1, fontSize: 17, paddingVertical: 10, marginLeft: 10, color: colors.text }} accessibilityLabel="Meetings search" returnKeyType="search" />
      </View>
      <Pills value={scope} onChange={setScope} options={[['all', 'All'], ['mine', 'My meetings'], ['shared', 'Shared']]} />
      {!!err && <Banner kind="error">{err}</Banner>}
      <ListCard>
        {rows === null ? (
          <Text style={[styles.muted, { padding: 18 }]}>Loading…</Text>
        ) : rows.length ? (
          rows.map((m, i) => <MeetingItem key={m.id} m={m} last={i === rows.length - 1} onPress={() => onOpen(m.id)} />)
        ) : (
          <Text style={[styles.muted, { padding: 18 }]}>{q ? `"${q}" kisi meeting mein nahi mila.` : 'Abhi koi meeting nahi. Record tab se pehli recording karo.'}</Text>
        )}
      </ListCard>
    </Page>
  );
}
