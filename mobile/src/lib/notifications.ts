// Follow-up alerts. They are LOCAL notifications scheduled on the phone from the follow-ups the server returned,
// so they work without any push service (remote push does not work in Expo Go on Android).
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

const CHANNEL = 'followups';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export type DueReminder = { id: number; lead_id: number; lead_name: string; scheduled_at: string; note?: string };

async function ensurePermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    // eslint-disable-next-line import/namespace
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Follow-ups', importance: Notifications.AndroidImportance.MAX });
  }
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

export async function cancelReminders() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    /* nothing scheduled */
  }
}

/** Replace everything scheduled with one alert per follow-up still to come. */
export async function scheduleReminders(reminders: DueReminder[]) {
  try {
    if (!(await ensurePermission())) return 0;
    await Notifications.cancelAllScheduledNotificationsAsync();
    let count = 0;
    for (const r of reminders) {
      const when = new Date(r.scheduled_at);
      if (when.getTime() <= Date.now() + 5000) continue;
      await Notifications.scheduleNotificationAsync({
        content: { title: `Follow up: ${r.lead_name}`, body: r.note || 'A follow-up is due now.', data: { leadId: r.lead_id } },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: CHANNEL },
      });
      count += 1;
    }
    return count;
  } catch {
    return 0; // alerts are a convenience: never break the screen
  }
}
