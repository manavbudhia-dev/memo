import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { MeetingRow } from './api';
import { Icon } from './icons';
import { Tag, colors, mins, styles, when } from './ui';

const STATUS: Record<string, string> = {
  queued: 'Line mein hai',
  transcribing: 'Notes ban rahe hain…',
  summarizing: 'Bas thoda aur…',
  error: 'Notes nahi ban paye',
};

/** One meeting in a list: play badge, title, time, tags or status. */
export function MeetingItem({ m, onPress, last }: { m: MeetingRow; onPress: () => void; last?: boolean }) {
  const ready = m.status === 'done';
  const title = m.title || (ready ? 'Meeting' : m.source === 'note' ? 'Naya note' : 'Nayi recording');
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${when(m.created_at)}`}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, borderBottomWidth: last ? 0 : 1, borderColor: colors.line, backgroundColor: pressed ? colors.pSoft2 : 'transparent' })}>
      <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: m.has_audio ? colors.pSoft2 : '#F6F6F9', borderWidth: 1, borderColor: m.has_audio ? '#ECE6FF' : '#EEE', alignItems: 'center', justifyContent: 'center', marginRight: 14 }}>
        <Icon name={m.has_audio ? 'play' : 'note'} size={20} color={m.has_audio ? colors.p : colors.muted2} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }} numberOfLines={1}>{title}</Text>
        <Text style={[styles.muted, { marginTop: 2 }]}>{when(m.created_at)}{m.duration_sec ? `  ·  ${mins(m.duration_sec)}` : ''}</Text>
        {ready ? (
          !!m.tags?.length && <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{m.tags.slice(0, 3).map((t) => <Tag key={t} text={t} />)}</View>
        ) : (
          <View style={{ alignSelf: 'flex-start', marginTop: 6, backgroundColor: m.status === 'error' ? colors.redSoft : colors.amberSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: m.status === 'error' ? colors.red : '#8A5A0B' }}>{STATUS[m.status] ?? m.status}</Text>
          </View>
        )}
      </View>
      <Icon name="chev" size={20} color={colors.muted2} />
    </Pressable>
  );
}

export function ListCard({ children }: { children: React.ReactNode }) {
  return <View style={[styles.card, { padding: 0, overflow: 'hidden' }]}>{children}</View>;
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <View style={{ height: 10, borderRadius: 10, backgroundColor: colors.pSoft, overflow: 'hidden', marginTop: 10 }} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}>
      <View style={{ width: `${Math.max(2, Math.min(100, value * 100))}%`, height: '100%', backgroundColor: colors.p, borderRadius: 10 }} />
    </View>
  );
}

/** The big round START / STOP button. */
export function BigRecordButton({ recording, disabled, onPress, idleLabel = 'START' }: { recording: boolean; disabled?: boolean; onPress: () => void; idleLabel?: string }) {
  const bg = recording ? colors.red : disabled ? '#C9C6D8' : colors.p;
  return (
    <Pressable onPress={onPress} disabled={disabled && !recording} accessibilityRole="button" accessibilityLabel={recording ? 'Recording band karo' : 'Recording shuru karo'}
      style={({ pressed }) => ({ alignSelf: 'center', width: 196, height: 196, borderRadius: 98, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', marginVertical: 16, opacity: pressed ? 0.88 : 1,
        shadowColor: bg, shadowOpacity: disabled ? 0 : 0.35, shadowRadius: 20, shadowOffset: { width: 0, height: 10 }, elevation: disabled ? 0 : 8 })}>
      <Icon name={recording ? 'stop' : 'mic'} size={58} color="#fff" strokeWidth={2} />
      <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 8, letterSpacing: 1 }}>{recording ? 'STOP' : idleLabel}</Text>
    </Pressable>
  );
}

/** Simple live level meter: a row of bars. */
export function LevelBars({ level, active }: { level: number; active: boolean }) {
  const n = 24;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 56 }} accessibilityElementsHidden>
      {Array.from({ length: n }).map((_, i) => {
        const wave = 0.45 + 0.55 * Math.abs(Math.sin((i / n) * Math.PI * 2 + level * 6));
        const h = active ? Math.max(6, 50 * level * wave) : 6;
        return <View key={i} style={{ width: 5, height: h, borderRadius: 4, backgroundColor: active ? colors.p : colors.line2, opacity: 0.45 + 0.55 * (active ? level : 0), marginHorizontal: 2.5 }} />;
      })}
    </View>
  );
}

export function fmtDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return (h ? `${h}:` : '') + `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
