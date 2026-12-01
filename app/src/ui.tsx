// Memo design system for the phone app: same purple look as the web dashboard.
// Big text and big tap targets; text also grows with the phone's font-size setting.
import React from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { Icon } from './icons';

export const colors = {
  bg: '#FAF9FE',
  card: '#FFFFFF',
  line: '#ECE9F6',
  line2: '#E2DEF2',
  text: '#12122A',
  ink2: '#2B2B45',
  muted: '#5E5D78',
  muted2: '#8A89A3',
  p: '#6A47F0',
  p2: '#5B39E3',
  pSoft: '#EFEAFF',
  pSoft2: '#F6F3FF',
  pInk: '#4C2FD0',
  blue: '#2F6BEF',
  blueSoft: '#E9F0FF',
  green: '#1E9E5A',
  greenSoft: '#E6F6EC',
  amberSoft: '#FFF3D6',
  red: '#D23F4E',
  redSoft: '#FDECEE',
  peach: '#FFF5EE',
  // kept for older imports
  border: '#ECE9F6',
  accent: '#6A47F0',
};

const shadow: ViewStyle = { shadowColor: '#3C288C', shadowOpacity: 0.07, shadowRadius: 14, shadowOffset: { width: 0, height: 4 }, elevation: 2 };

export function Card({ children, style, onPress, label }: { children: React.ReactNode; style?: ViewStyle | ViewStyle[]; onPress?: () => void; label?: string }) {
  const body = <View style={[styles.card, style as ViewStyle]}>{children}</View>;
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}>
      {body}
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  kind = 'primary',
  disabled,
  loading,
  icon,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger' | 'go';
  disabled?: boolean;
  loading?: boolean;
  icon?: string;
  style?: ViewStyle;
}) {
  const bg = kind === 'primary' ? colors.p : kind === 'go' ? colors.green : kind === 'danger' ? '#fff' : '#fff';
  const fg = kind === 'primary' || kind === 'go' ? '#fff' : kind === 'danger' ? colors.red : colors.text;
  const border = kind === 'secondary' ? colors.line2 : kind === 'danger' ? '#F3C9CE' : 'transparent';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      style={({ pressed }) => [
        styles.btn,
        { backgroundColor: bg, borderColor: border, opacity: disabled ? 0.45 : pressed ? 0.85 : 1 },
        kind === 'primary' && { shadowColor: colors.p2, shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 5 }, elevation: 4 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {!!icon && <Icon name={icon} size={20} color={fg} />}
          <Text style={[styles.btnText, { color: fg, marginLeft: icon ? 8 : 0 }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export function H1({ children, style }: { children: React.ReactNode; style?: TextStyle }) {
  return (
    <Text style={[styles.h1, style]} accessibilityRole="header">
      {children}
    </Text>
  );
}
export function Sub({ children }: { children: React.ReactNode }) {
  return <Text style={styles.sub}>{children}</Text>;
}
export function Muted({ children, style }: { children: React.ReactNode; style?: TextStyle }) {
  return <Text style={[styles.muted, style]}>{children}</Text>;
}
export function ErrorText({ children }: { children: React.ReactNode }) {
  return <Banner kind="error">{children}</Banner>;
}

/** Round soft-purple icon badge used on cards. */
export function IconBadge({ name, size = 48, color = colors.pInk, bg = colors.pSoft, square }: { name: string; size?: number; color?: string; bg?: string; square?: boolean }) {
  return (
    <View style={{ width: size, height: size, borderRadius: square ? size * 0.28 : size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={name} size={size * 0.48} color={color} />
    </View>
  );
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 22, marginBottom: 12 }}>
      <Text style={styles.h2} accessibilityRole="header">
        {children}
      </Text>
      {right}
    </View>
  );
}

/** Coloured message box. kind: info (yellow), ok (green), error (red), peach. busy = spinner. */
export function Banner({
  kind = 'info',
  icon,
  busy,
  children,
  action,
}: {
  kind?: 'info' | 'ok' | 'error' | 'peach';
  icon?: string;
  busy?: boolean;
  children: React.ReactNode;
  action?: { title: string; onPress: () => void };
}) {
  const bg = kind === 'ok' ? colors.greenSoft : kind === 'error' ? colors.redSoft : kind === 'peach' ? colors.peach : '#FFF8E6';
  const bc = kind === 'ok' ? '#C9EBD6' : kind === 'error' ? '#F6CDD2' : kind === 'peach' ? '#FBE2D2' : '#F7E7B8';
  const ic = icon ?? (kind === 'ok' ? 'checkc' : kind === 'error' ? 'info' : 'info');
  const icColor = kind === 'ok' ? colors.green : kind === 'error' ? colors.red : colors.pInk;
  return (
    <View style={[styles.banner, { backgroundColor: bg, borderColor: bc }]} accessibilityRole="alert">
      <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
        {busy ? <ActivityIndicator color={colors.p} style={{ marginRight: 12, marginTop: 2 }} /> : <View style={{ marginRight: 12, marginTop: 1 }}><Icon name={ic} size={22} color={icColor} /></View>}
        <View style={{ flex: 1 }}>{typeof children === 'string' ? <Text style={styles.body}>{children}</Text> : children}</View>
      </View>
      {action && <Button title={action.title} kind="secondary" onPress={action.onPress} style={{ marginTop: 12 }} />}
    </View>
  );
}

const TAGC: Record<string, [string, string]> = {
  client: ['#E9F0FF', '#2556C8'], budget: ['#E6F6EC', '#1E7D48'], product: ['#EFEAFF', '#4C2FD0'], planning: ['#FFF3D6', '#A4670F'],
  team: ['#E9F0FF', '#2556C8'], design: ['#FDE8EF', '#C23C6B'], review: ['#EFEDFB', '#4A3FB5'],
};
const TAGS: [string, string][] = [['#E9F0FF', '#2556C8'], ['#E6F6EC', '#1E7D48'], ['#EFEAFF', '#4C2FD0'], ['#FFF3D6', '#A4670F'], ['#FDE8EF', '#C23C6B'], ['#EFEDFB', '#4A3FB5']];
export function tagColors(t: string): [string, string] {
  const k = t.toLowerCase().trim();
  if (TAGC[k]) return TAGC[k];
  let h = 0;
  for (const ch of k) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TAGS[h % TAGS.length];
}
export function Tag({ text }: { text: string }) {
  const [bg, fg] = tagColors(text);
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 11, paddingVertical: 4, marginRight: 6, marginTop: 6 }}>
      <Text style={{ color: fg, fontSize: 14, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

/** Pill tabs like "All / My meetings / Shared". */
export function Pills<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }} accessibilityRole="tablist">
      {options.map(([v, label]) => {
        const on = v === value;
        return (
          <Pressable key={v} onPress={() => onChange(v)} accessibilityRole="tab" accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 16, paddingVertical: 9, borderRadius: 999, marginRight: 8, marginBottom: 8, backgroundColor: on ? colors.p : '#F2F1F7' }}>
            <Text style={{ color: on ? '#fff' : colors.ink2, fontWeight: '600', fontSize: 15 }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Scrollable page with the soft purple background. */
export function Page({ children, refresh }: { children: React.ReactNode; refresh?: React.ReactElement }) {
  return (
    <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" refreshControl={refresh as any}>
      {children}
    </ScrollView>
  );
}

export function BackLink({ label = 'Wapas', onPress }: { label?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={12} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, alignSelf: 'flex-start' }}>
      <Icon name="back" size={20} color={colors.ink2} />
      <Text style={{ fontSize: 17, fontWeight: '600', color: colors.ink2, marginLeft: 6 }}>{label}</Text>
    </Pressable>
  );
}

/** "Aaj, 3:40 PM", "Kal, 9:10 AM", "Mon, 2 Dec, 4:00 PM". */
export function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date(new Date().toDateString()).getTime();
  const day = new Date(d.toDateString()).getTime();
  const diff = Math.round((today - day) / 86400000);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (diff === 0) return `Aaj, ${time}`;
  if (diff === 1) return `Kal, ${time}`;
  return `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${time}`;
}
export const mins = (s?: number | null) => (s ? `${Math.max(1, Math.round(s / 60))} min` : '');

export const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 20, padding: 18, marginBottom: 14, borderWidth: 1, borderColor: colors.line, ...shadow },
  banner: { borderRadius: 18, padding: 16, marginBottom: 14, borderWidth: 1 },
  btn: { minHeight: 56, paddingVertical: 13, paddingHorizontal: 20, borderRadius: 16, alignItems: 'center', justifyContent: 'center', marginTop: 10, borderWidth: 1.5 },
  btnText: { fontSize: 17, fontWeight: '700' },
  h1: { fontSize: 30, fontWeight: '800', color: colors.text, marginBottom: 6, letterSpacing: -0.4 },
  sub: { fontSize: 17, color: colors.muted, marginBottom: 18, lineHeight: 24 },
  h2: { fontSize: 21, fontWeight: '700', color: colors.text },
  h3: { fontSize: 18, fontWeight: '700', color: colors.text },
  muted: { color: colors.muted, fontSize: 15, lineHeight: 22 },
  body: { color: colors.text, fontSize: 17, lineHeight: 25 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line2, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14, fontSize: 17, color: colors.text, marginTop: 8 },
});
