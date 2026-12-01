import * as Notifications from 'expo-notifications';
import type { Task } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

const REMIND_HOUR = 9; // 9 AM on the due date

export async function ensurePermission(): Promise<boolean> {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  const req = await Notifications.requestPermissionsAsync();
  return req.granted;
}

/** Re-creates reminders for all open tasks that have a due date in the future. */
export async function syncReminders(tasks: Task[]): Promise<number> {
  if (!(await ensurePermission())) return 0;
  await Notifications.cancelAllScheduledNotificationsAsync();
  let count = 0;
  const now = Date.now();
  for (const t of tasks) {
    if (t.done || !/^\d{4}-\d{2}-\d{2}$/.test(t.due_date)) continue;
    const [y, m, d] = t.due_date.split('-').map(Number);
    const when = new Date(y, m - 1, d, REMIND_HOUR, 0, 0);
    if (when.getTime() <= now) continue;
    await Notifications.scheduleNotificationAsync({
      content: { title: 'Aaj ka task', body: t.task, data: { taskId: t.id } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when },
    });
    count++;
  }
  return count;
}
