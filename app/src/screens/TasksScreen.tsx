import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { api, Task } from '../api';
import { friendly } from '../errors';
import { syncReminders } from '../reminders';
import { ListCard } from '../components';
import { Icon } from '../icons';
import { Banner, H1, Muted, Page, Sub, colors, styles } from '../ui';

function due(t: Task): { text: string; late: boolean; soon: boolean } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.due_date)) return t.due ? { text: t.due, late: false, soon: false } : null;
  const d = new Date(+t.due_date.slice(0, 4), +t.due_date.slice(5, 7) - 1, +t.due_date.slice(8, 10));
  const days = Math.round((d.getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
  const label = d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  if (t.done) return null;
  if (days < 0) return { text: `Late ho gaya (${label} tak tha)`, late: true, soon: false };
  if (days === 0) return { text: 'Aaj karna hai', late: false, soon: true };
  if (days === 1) return { text: 'Kal tak', late: false, soon: true };
  return { text: `${label} tak`, late: false, soon: false };
}

export default function TasksScreen({ onOpenMeeting }: { onOpenMeeting: (id: number) => void }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [reminders, setReminders] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const t = await api.tasks();
      setTasks(t);
      setReminders(await syncReminders(t));
    } catch (e) {
      setErr(friendly(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggle(t: Task) {
    const done = !t.done;
    const next = tasks.map((x) => (x.id === t.id ? { ...x, done: done ? 1 : 0 } : x));
    setTasks(next);
    try {
      await api.setTaskDone(t.id, done);
      setReminders(await syncReminders(next));
    } catch (e) {
      setErr(friendly(e));
      load();
    }
  }

  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  const row = (t: Task) => {
    const d = due(t);
    return (
      <View key={t.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: 1, borderColor: colors.line }}>
        <Pressable
          onPress={() => toggle(t)}
          hitSlop={14}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: !!t.done }}
          accessibilityLabel={t.task}
          style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 2.5, borderColor: t.done ? colors.green : '#BDB6D8', backgroundColor: t.done ? colors.green : '#fff', marginRight: 14, alignItems: 'center', justifyContent: 'center' }}
        >
          {!!t.done && <Icon name="check" size={22} color="#fff" strokeWidth={2.6} />}
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.body, { fontWeight: '600' }, t.done ? { textDecorationLine: 'line-through', color: colors.muted } : null]}>{t.task}</Text>
          {!!d && <Text style={{ fontSize: 16, marginTop: 2, color: d.late ? colors.red : colors.text, fontWeight: d.late || d.soon ? '700' : '400' }}>{d.text}</Text>}
          <Text onPress={() => onOpenMeeting(t.meeting_id)} style={[styles.muted, { textDecorationLine: 'underline', marginTop: 2 }]}>
            {t.owner ? `${t.owner} · ` : ''}Meeting dekho
          </Text>
        </View>
      </View>
    );
  };

  return (
    <Page refresh={<RefreshControl refreshing={loading} onRefresh={load} />}>
      <H1>To-do</H1>
      <Sub>Meetings se nikle kaam. Kaam ho jaye to gola dabao.</Sub>
      {!!err && <Banner kind="error">{err}</Banner>}
      {!open.length && !loading && !err && <Banner kind="ok" icon="🎉">Sab kaam ho gaye! Kuch baaki nahi hai.</Banner>}
      {!!open.length && <ListCard>{open.map(row)}</ListCard>}
      {!!reminders && <Muted>🔔 Kaam wale din subah 9 baje yaad dilayenge.</Muted>}
      {!!done.length && (
        <Pressable onPress={() => setShowDone(!showDone)} style={{ paddingVertical: 16 }} accessibilityRole="button">
          <Text style={[styles.body, { textDecorationLine: 'underline' }]}>
            {showDone ? 'Ho chuke kaam chhupao' : `Ho chuke kaam dekho (${done.length})`}
          </Text>
        </Pressable>
      )}
      {showDone && <ListCard>{done.map(row)}</ListCard>}
    </Page>
  );
}
