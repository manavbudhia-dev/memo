// Keeps pendant sync + uploads running when the app is in the background.
// Android shows a small permanent notification while this runs (required for background Bluetooth).
import * as SecureStore from 'expo-secure-store';
import BackgroundService from 'react-native-background-actions';
import { pendant } from './pendant';
import { ensurePermission } from './reminders';
import { uploadPending } from './uploads';

const KEY = 'memo_autosync_v1';
const EVERY_MS = 3 * 60 * 1000;   // check the pendant every 3 minutes
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function task() {
  while (BackgroundService.isRunning()) {
    try {
      await pendant.autoSyncOnce();
      const s = pendant.state;
      const text = s.connected
        ? `Pendant juda hai${s.status ? ` · battery ${s.status.battery}%` : ''}${s.status?.recording ? ' · recording chal rahi hai' : ''}`
        : 'Pendant paas aate hi recordings apne aap aa jayengi';
      await BackgroundService.updateNotification({ taskDesc: text });
    } catch {}
    await sleep(EVERY_MS);
  }
}

export async function isAutoSyncOn(): Promise<boolean> {
  return (await SecureStore.getItemAsync(KEY)) === '1';
}

export async function setAutoSync(on: boolean) {
  await SecureStore.setItemAsync(KEY, on ? '1' : '0');
  if (on) await startService();
  else if (BackgroundService.isRunning()) await BackgroundService.stop();
}

export async function startService() {
  if (BackgroundService.isRunning()) return;
  await ensurePermission();  // notification permission (Android 13+)
  await BackgroundService.start(task, {
    taskName: 'MemoSync',
    taskTitle: 'Memo',
    taskDesc: 'Pendant se recordings sync ho rahi hain',
    taskIcon: { name: 'ic_launcher', type: 'mipmap' },
    color: '#6A47F0',
    foregroundServiceType: ['connectedDevice'],
    parameters: {},
  });
}

/** Call once on app start: resumes background sync if the user switched it on. */
export async function resumeAutoSync() {
  if (await isAutoSyncOn()) startService().catch(() => {});
  else uploadPending();
}
