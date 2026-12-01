import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { authHeaders, isSignedIn, loadSettings } from './api';

/**
 * Keeps the phone in step with the AI settings you edit on the dashboard.
 *
 * - requestSync() can be called from anywhere, as often as you like: calls are
 *   debounced (DEBOUNCE_MS of quiet before one fetch) and only one fetch runs at a time.
 * - The server returns an ETag; we send it back and get 304 Not Modified when nothing
 *   changed, so a sync usually costs one tiny request.
 * - Triggers: app start, app coming back to the foreground, opening the Assistant,
 *   signing in, and a slow timer while the app is open.
 *
 * The API key itself stays on the server. The phone only learns which provider/model
 * is active; assistant questions go through the server, which adds the key.
 */
export type AiConfig = {
  provider: 'none' | 'openai' | 'anthropic';
  base_url: string;
  model: string;
  has_key: boolean;
  key_hint: string;
  ready: boolean;
  version: number;
  updated_at: string | null;
};

export type SyncState = {
  ai: AiConfig | null;
  lastSync: number | null; // ms timestamp of the last successful check
  syncing: boolean;
  error: string;
};

const STORE_KEY = 'memo_sync_v1';
const DEBOUNCE_MS = 1000;
const MIN_GAP_MS = 5000; // ignore triggers this soon after a successful check (unless forced)
const POLL_MS = 60_000;

let state: SyncState = { ai: null, lastSync: null, syncing: false, error: '' };
let etag = '';
let loaded = false;
const listeners = new Set<(s: SyncState) => void>();

function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

async function loadCache() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await SecureStore.getItemAsync(STORE_KEY);
    if (raw) {
      const c = JSON.parse(raw) as { ai: AiConfig; etag: string; lastSync: number };
      etag = c.etag || '';
      set({ ai: c.ai, lastSync: c.lastSync });
    }
  } catch {}
}

let inflight: Promise<void> | null = null;

async function doSync(force: boolean): Promise<void> {
  await loadCache();
  if (inflight) return inflight; // one at a time
  if (!force && state.lastSync && Date.now() - state.lastSync < MIN_GAP_MS) return;
  inflight = (async () => {
    const s = await loadSettings();
    if (!isSignedIn(s)) return;
    set({ syncing: true });
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15_000);
      const res = await fetch(s.serverUrl + '/sync', {
        headers: { ...authHeaders(s), ...(etag ? { 'If-None-Match': etag } : {}) },
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      if (res.status === 304) {
        set({ lastSync: Date.now(), error: '' });
      } else if (res.ok) {
        const body = (await res.json()) as { ai: AiConfig };
        etag = res.headers.get('etag') || '';
        set({ ai: body.ai, lastSync: Date.now(), error: '' });
      } else {
        set({ error: `Sync fail (${res.status})` });
        return;
      }
      await SecureStore.setItemAsync(STORE_KEY, JSON.stringify({ ai: state.ai, etag, lastSync: state.lastSync }));
    } catch (e: any) {
      set({ error: e?.name === 'AbortError' ? 'Sync timeout' : 'Offline: ' + (e?.message ?? e) });
    } finally {
      set({ syncing: false });
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingForce = false;

/** Debounced: many calls in a burst become one network request. */
export function requestSync(force = false) {
  pendingForce = pendingForce || force;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const f = pendingForce;
    pendingForce = false;
    doSync(f);
  }, DEBOUNCE_MS);
}

/** Skips the debounce (pull-to-refresh, right after sign-in). */
export function syncNow(): Promise<void> {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = null;
  pendingForce = false;
  return doSync(true);
}

export function resetSync() {
  etag = '';
  set({ ai: null, lastSync: null, error: '' });
  SecureStore.deleteItemAsync(STORE_KEY).catch(() => {});
}

/** Call once from App: syncs on start, on foreground, and every minute while open. */
export function startAutoSync(): () => void {
  loadCache().then(() => requestSync());
  let poll: ReturnType<typeof setInterval> | null = setInterval(() => requestSync(), POLL_MS);
  const sub = AppState.addEventListener('change', (st) => {
    if (st === 'active') {
      requestSync();
      if (!poll) poll = setInterval(() => requestSync(), POLL_MS);
    } else if (poll) {
      clearInterval(poll); // no polling in the background
      poll = null;
    }
  });
  return () => {
    sub.remove();
    if (poll) clearInterval(poll);
  };
}

export function useSync(): SyncState {
  const [s, setS] = useState(state);
  useEffect(() => {
    listeners.add(setS);
    loadCache();
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}

export function ago(ts: number | null): string {
  if (!ts) return 'kabhi nahi';
  const sec = Math.round((Date.now() - ts) / 1000);
  if (sec < 60) return 'abhi';
  if (sec < 3600) return `${Math.round(sec / 60)} min pehle`;
  return `${Math.round(sec / 3600)} ghante pehle`;
}
