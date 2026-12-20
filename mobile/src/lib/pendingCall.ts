// "Update your last call": the phone remembers the last call it started until an outcome is saved for that lead,
// so the reminder survives closing the app. Stored on the phone only.
import * as SecureStore from 'expo-secure-store';

const KEY = 'pending_call';
export type PendingCall = { leadId: number; name: string; at: number };

export async function rememberCall(leadId: number, name: string) {
  try {
    await SecureStore.setItemAsync(KEY, JSON.stringify({ leadId, name, at: Date.now() } satisfies PendingCall));
  } catch {
    /* the reminder is a convenience: never block the call */
  }
}

export async function pendingCall(): Promise<PendingCall | null> {
  try {
    const raw = await SecureStore.getItemAsync(KEY);
    return raw ? (JSON.parse(raw) as PendingCall) : null;
  } catch {
    return null;
  }
}

/** Forget it. With a lead id, only if that is the lead it was waiting for. */
export async function forgetCall(leadId?: number) {
  try {
    if (leadId !== undefined) {
      const now = await pendingCall();
      if (now && now.leadId !== leadId) return;
    }
    await SecureStore.deleteItemAsync(KEY);
  } catch {
    /* nothing stored */
  }
}
