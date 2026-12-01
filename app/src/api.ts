import * as SecureStore from 'expo-secure-store';

export type User = { email: string; name: string; picture: string };
/** token = session from Google sign-in (preferred). apiKey = old fallback for scripts/testing. */
export type Settings = { serverUrl: string; apiKey: string; token: string; user: User | null };

export const DEFAULT_SERVER = 'https://memo.zealcoder.in';

export type ActionItem = { task: string; owner?: string; due?: string; due_date?: string };
export type Summary = {
  title?: string;
  summary?: string;
  key_points?: string[];
  decisions?: string[];
  action_items?: ActionItem[];
  numbers?: string[];
};
export type MeetingRow = {
  id: number;
  created_at: string;
  source: string;
  status: string;
  duration_sec: number | null;
  title: string | null;
  tags?: string[];
  owner?: string | null;
  workspace?: string | null;
  has_audio?: boolean;
};
export type Stats = {
  days: number;
  meetings: number;
  recorded_sec: number;
  action_items: number;
  decisions: number;
  open_tasks: number;
  overdue_tasks: number;
  upcoming: (Task & { meeting_title?: string | null })[];
};
export type Workspace = { id: string; name: string; color: string };
export type Meeting = MeetingRow & {
  language: string | null;
  transcript: string | null;
  summary: Summary | null;
  error: string | null;
};
export type Task = {
  id: number;
  meeting_id: number;
  task: string;
  owner: string;
  due: string;
  due_date: string;
  done: number;
};

const KEY = 'memo_settings_v1';
let cached: Settings | null = null;

export async function loadSettings(): Promise<Settings> {
  if (cached) return cached;
  const raw = await SecureStore.getItemAsync(KEY);
  const saved = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
  cached = { serverUrl: DEFAULT_SERVER, apiKey: '', token: '', user: null, ...saved };
  return cached;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await loadSettings();
  const next = { ...cur, ...patch };
  next.serverUrl = (next.serverUrl || '').trim().replace(/\/+$/, '');
  next.apiKey = (next.apiKey || '').trim();
  cached = next;
  await SecureStore.setItemAsync(KEY, JSON.stringify(next));
  authListeners.forEach((l) => l(isSignedIn(next)));
  return next;
}

export const isSignedIn = (s: Settings) => !!s.serverUrl && (!!s.token || !!s.apiKey);

/** Headers that prove who we are: Google session first, API key as fallback. */
export function authHeaders(s: Settings): Record<string, string> {
  if (s.token) return { Authorization: `Bearer ${s.token}` };
  if (s.apiKey) return { 'X-API-Key': s.apiKey };
  return {};
}

type AuthListener = (signedIn: boolean) => void;
const authListeners = new Set<AuthListener>();
export function onAuthChange(l: AuthListener): () => void {
  authListeners.add(l);
  return () => authListeners.delete(l);
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const s = await loadSettings();
  if (!isSignedIn(s)) throw new HttpError(401, 'Pehle login karo');
  const res = await fetch(s.serverUrl + path, {
    ...init,
    headers: { ...authHeaders(s), 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (res.status === 401 && s.token) {
    // session expired or email removed from ALLOWED_EMAILS
    await saveSettings({ token: '', user: null });
  }
  if (!res.ok) {
    let msg = text;
    try {
      msg = JSON.parse(text).detail ?? text;
    } catch {}
    throw new HttpError(res.status, typeof msg === 'string' ? msg : `Error ${res.status}`);
  }
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export const api = {
  health: () => call<{ ok: boolean }>('/health'),
  me: () => call<User & { via: string; is_admin?: boolean }>('/auth/me'),
  meetings: (opts: { q?: string; scope?: 'all' | 'mine' | 'shared'; limit?: number; workspace?: string } = {}) =>
    call<MeetingRow[]>(`/meetings?${new URLSearchParams({ limit: String(opts.limit ?? 100), q: opts.q ?? '', scope: opts.scope ?? 'all', workspace: opts.workspace ?? '' })}`),
  meeting: (id: number) => call<Meeting>(`/meetings/${id}`),
  patchMeeting: (id: number, body: { title?: string; workspace?: string }) => call<Meeting>(`/meetings/${id}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteMeeting: (id: number) => call<{ deleted: boolean }>(`/meetings/${id}`, { method: 'DELETE' }),
  stats: (days = 7) => call<Stats>(`/stats?days=${days}`),
  workspaces: () => call<Workspace[]>('/workspaces'),
  addNote: (text: string, title = '', workspace = '') => call<{ id: number }>('/notes', { method: 'POST', body: JSON.stringify({ text, title, workspace }) }),
  ask: (question: string, history: ChatTurn[] = [], meetingId?: number | null) =>
    call<{ answer: string; model?: string }>('/ask', { method: 'POST', body: JSON.stringify({ question, history, meeting_id: meetingId ?? null }) }),
  tasks: () => call<Task[]>('/tasks'),
  setTaskDone: (id: number, done: boolean) =>
    call<{ id: number; done: boolean }>(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ done }) }),
};
