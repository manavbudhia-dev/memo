import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { api, loadSettings, MeetingRow, Stats } from '../api';
import { ListCard, MeetingItem } from '../components';
import { friendly } from '../errors';
import { Icon } from '../icons';
import { Banner, Card, H1, IconBadge, Page, Pills, SectionTitle, Sub, colors, styles } from '../ui';

type Go = { record: () => void; ask: () => void; note: () => void; meeting: (id: number) => void; meetings: () => void; todo: () => void };

export default function HomeScreen({ go }: { go: Go }) {
  const [name, setName] = useState('');
  const [rows, setRows] = useState<MeetingRow[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [scope, setScope] = useState<'all' | 'mine' | 'shared'>('all');
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const [r, s] = await Promise.all([api.meetings({ limit: 5, scope }), api.stats(7)]);
      setRows(r);
      setStats(s);
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    loadSettings().then((s) => setName((s.user?.name || '').trim().split(/\s+/)[0] || ''));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const h = new Date().getHours();
  const hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

  return (
    <Page refresh={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <H1>{hello}{name ? `, ${name[0].toUpperCase()}${name.slice(1)}` : ''} 👋</H1>
      <Sub>Meetings record karo, notes aur to-dos apne aap banenge.</Sub>

      {/* hero */}
      <Pressable onPress={go.record} accessibilityRole="button" accessibilityLabel="Record a meeting"
        style={({ pressed }) => ({ backgroundColor: colors.p, borderRadius: 24, padding: 22, marginBottom: 14, opacity: pressed ? 0.9 : 1, shadowColor: colors.p2, shadowOpacity: 0.3, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 6 })}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <IconBadge name="mic" size={58} color="#fff" bg="rgba(255,255,255,0.22)" />
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {[10, 22, 14, 34, 44, 26, 38, 18, 28, 12].map((x, i) => <View key={i} style={{ width: 4, height: x, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.55)', marginHorizontal: 2 }} />)}
          </View>
        </View>
        <Text style={{ color: '#fff', fontSize: 24, fontWeight: '800', marginTop: 22 }}>Record a meeting</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
          <Text style={{ color: '#E7E1FF', fontSize: 16 }}>Pendant ya phone se record karo</Text>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' }}><Icon name="arrow" size={20} color="#fff" /></View>
        </View>
      </Pressable>

      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Card style={{ flex: 1, minHeight: 160 }} onPress={go.ask} label="Ask a question">
          <IconBadge name="chat" />
          <Text style={[styles.h3, { marginTop: 18 }]}>Ask a question</Text>
          <Text style={[styles.muted, { marginTop: 4 }]}>“Client ne budget kya bola?”</Text>
        </Card>
        <Card style={{ flex: 1, minHeight: 160 }} onPress={go.note} label="Add a note">
          <IconBadge name="plus" />
          <Text style={[styles.h3, { marginTop: 18 }]}>Add a note</Text>
          <Text style={[styles.muted, { marginTop: 4 }]}>Kuch bhi likh lo</Text>
        </Card>
      </View>

      {!!err && <Banner kind="error">{err}</Banner>}

      {stats && (
        <View style={{ backgroundColor: colors.pSoft2, borderRadius: 20, borderWidth: 1, borderColor: '#E9E3FF', padding: 18, marginTop: 4, marginBottom: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Icon name="sparkles" size={22} color={colors.p} />
            <Text style={[styles.h3, { marginLeft: 8 }]}>AI Insights</Text>
            <Text style={[styles.muted, { marginLeft: 'auto' }]}>Is hafte</Text>
          </View>
          <Text style={{ fontSize: 22, fontWeight: '800', color: colors.text, marginTop: 12 }}>{pl(stats.meetings, 'meeting')}, {pl(stats.action_items, 'action item')}</Text>
          {[
            ['checkc', `${pl(stats.action_items, 'action item')} mile`, go.todo],
            ['users', `${pl(stats.decisions, 'decision')} liye gaye`, go.meetings],
            ['bolt', `${stats.open_tasks} kaam baaki${stats.overdue_tasks ? ` (${stats.overdue_tasks} late)` : ''}`, go.todo],
          ].map(([icon, text, fn]) => (
            <Pressable key={icon as string} onPress={fn as () => void} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10 }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: '#fff', borderWidth: 1, borderColor: '#ECE6FF', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                <Icon name={icon as string} size={20} color={colors.pInk} />
              </View>
              <Text style={[styles.body, { flex: 1 }]}>{text as string}</Text>
              <Icon name="chev" size={20} color={colors.ink2} />
            </Pressable>
          ))}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {[
              [String(stats.meetings), 'Meetings', colors.pSoft, colors.pInk],
              [stats.recorded_sec >= 3600 ? `${(stats.recorded_sec / 3600).toFixed(1)} h` : `${Math.round(stats.recorded_sec / 60)} m`, 'Recorded', '#EEF4FF', '#2A55C0'],
              [String(stats.open_tasks), 'To-dos', '#EAF7EF', '#1A6E41'],
            ].map(([v, l, bg, fg]) => (
              <View key={l} style={{ flex: 1, backgroundColor: bg, borderRadius: 14, paddingVertical: 12, alignItems: 'center' }}>
                <Text style={{ fontSize: 22, fontWeight: '800', color: fg }}>{v}</Text>
                <Text style={{ fontSize: 14, color: colors.ink2 }}>{l}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      <SectionTitle right={<Pressable onPress={go.meetings} hitSlop={10}><Text style={{ color: colors.pInk, fontWeight: '600', fontSize: 15 }}>See all →</Text></Pressable>}>Recent meetings</SectionTitle>
      <Pills value={scope} onChange={setScope} options={[['all', 'All'], ['mine', 'My meetings'], ['shared', 'Shared']]} />
      <ListCard>
        {rows === null ? (
          <Text style={[styles.muted, { padding: 18 }]}>Loading…</Text>
        ) : rows.length ? (
          rows.map((m, i) => <MeetingItem key={m.id} m={m} last={i === rows.length - 1} onPress={() => go.meeting(m.id)} />)
        ) : (
          <Text style={[styles.muted, { padding: 18 }]}>{scope === 'shared' ? 'Doosron ki koi meeting nahi.' : 'Abhi koi meeting nahi. Upar "Record a meeting" dabao.'}</Text>
        )}
      </ListCard>

      {!!stats?.upcoming.length && (
        <>
          <SectionTitle>Upcoming</SectionTitle>
          <Card>
            {stats.upcoming.map((t) => (
              <Pressable key={t.id} onPress={() => go.meeting(t.meeting_id)} style={{ flexDirection: 'row', paddingVertical: 8 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.blue, marginTop: 7, marginRight: 14 }} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.body, { fontWeight: '700' }]}>{t.task}</Text>
                  <Text style={styles.muted}>{t.due_date}{t.meeting_title ? ` · ${t.meeting_title}` : ''}</Text>
                </View>
              </Pressable>
            ))}
          </Card>
        </>
      )}
    </Page>
  );
}
