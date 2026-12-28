// Calls read from the phone's own call log, its recorder's files, and a small queue for when there is no signal.
// The native part only exists in a development build of the app; in Expo Go `available` is false and the app keeps
// working with calls typed in by hand.
import { requireOptionalNativeModule } from 'expo';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';

import { api, ApiError, fileForm } from './api';

export type DeviceCall = { id: string; number: string; type: 'outgoing' | 'incoming' | 'missed'; date: number; duration: number };
type Recording = { uri: string; name: string; modified: number };
type Native = {
  getCalls(since: number): Promise<DeviceCall[]>;
  pickFolder(): Promise<string | null>;
  listRecordings(folder: string, from: number, to: number): Promise<Recording[]>;
  copyToCache(uri: string, name: string): Promise<string>;
};

const native = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('CallCapture') : null;
export const available = !!native;

const FOLDER_KEY = 'recording_folder';
// The server accepts these as a recording; others (amr, 3gp) are refused, so they are not sent
const TYPES: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg' };

export async function allowCallLog(ask: boolean): Promise<boolean> {
  if (!native) return false;
  const permission = PermissionsAndroid.PERMISSIONS.READ_CALL_LOG;
  if (await PermissionsAndroid.check(permission)) return true;
  if (!ask) return false;
  return (await PermissionsAndroid.request(permission)) === PermissionsAndroid.RESULTS.GRANTED;
}

export async function recentDeviceCalls(since: number): Promise<DeviceCall[]> {
  if (!native || !(await allowCallLog(false))) return [];
  try {
    return await native.getCalls(since);
  } catch {
    return [];
  }
}

const lastTen = (n: string) => n.replace(/\D/g, '').slice(-10);
export const sameNumber = (a: string, b: string) => !!lastTen(a) && lastTen(a) === lastTen(b);

/** The newest call with this number since a moment. */
export async function callWith(number: string, since: number): Promise<DeviceCall | null> {
  return (await recentDeviceCalls(since)).find((c) => sameNumber(c.number, number)) ?? null;
}

export const recordingFolder = () => SecureStore.getItemAsync(FOLDER_KEY);

export async function chooseFolder(): Promise<string | null> {
  if (!native) return null;
  const folder = await native.pickFolder();
  if (folder) await SecureStore.setItemAsync(FOLDER_KEY, folder);
  return folder;
}

export const forgetFolder = () => SecureStore.deleteItemAsync(FOLDER_KEY);

export async function latestRecordings(): Promise<Recording[]> {
  const folder = await recordingFolder();
  if (!native || !folder) return [];
  return (await native.listRecordings(folder, Date.now() - 30 * 24 * 3600 * 1000, Date.now() + 60000)).slice(0, 5);
}

/** The file the phone's recorder saved for this call: written while or just after it, preferably named with the number. */
async function findRecording(call: DeviceCall): Promise<Recording | null> {
  const folder = await recordingFolder();
  if (!native || !folder || !call.duration) return null;
  const end = call.date + call.duration * 1000;
  const files = await native.listRecordings(folder, call.date - 30000, end + 180000);
  const named = files.find((f) => f.name.replace(/\D/g, '').includes(lastTen(call.number)));
  return named ?? (files.length === 1 ? files[0] : null);
}

// ── the queue: calls and recordings that could not be sent yet ────────────────
type Job = { body?: Record<string, unknown>; recording?: { leadId: number; call: DeviceCall } };
const queueFile = () => new File(Paths.document, 'call-queue.json');

async function readQueue(): Promise<Job[]> {
  try {
    const file = queueFile();
    return file.exists ? (JSON.parse(await file.text()) as Job[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(jobs: Job[]) {
  const file = queueFile();
  if (!file.exists) file.create();
  file.write(JSON.stringify(jobs.slice(-50)));
}

export async function queued(): Promise<number> {
  return (await readQueue()).length;
}

async function addJob(job: Job) {
  writeQueue([...(await readQueue()), job]);
}

/** 'sent', or 'queued' when the server cannot be reached. A refusal by the server is thrown. */
export async function saveCall(body: Record<string, unknown>): Promise<'sent' | 'queued'> {
  try {
    await api('/api/activities/', { method: 'POST', body });
    return 'sent';
  } catch (e) {
    if (!(e instanceof ApiError) || e.status !== 0) throw e;
    await addJob({ body });
    return 'queued';
  }
}

async function upload(leadId: number, call: DeviceCall): Promise<boolean> {
  const found = await findRecording(call);
  const type = found && TYPES[found.name.split('.').pop()!.toLowerCase()];
  if (!native || !found || !type) return false;
  const uri = await native.copyToCache(found.uri, found.name);
  const name = `call-${call.id}.${found.name.split('.').pop()!.toLowerCase()}`;
  await api('/api/documents/', { method: 'POST', form: fileForm({ lead: String(leadId), file_name: `[Recording] ${name}`, category: 'call_recording' }, { uri, name, type }) });
  return true;
}

/** Attach the recording of a call to the lead; kept for later when there is no signal. */
export async function sendRecording(leadId: number, call: DeviceCall): Promise<void> {
  try {
    await upload(leadId, call);
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) await addJob({ recording: { leadId, call } });
  }
}

let flushing = false;
/** Send what is waiting. Stops at the first "no signal"; drops what the server refuses, or it would block the rest. */
export async function flushQueue(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    let jobs = await readQueue();
    while (jobs.length) {
      const job = jobs[0];
      try {
        if (job.body) await api('/api/activities/', { method: 'POST', body: job.body });
        if (job.recording) await upload(job.recording.leadId, job.recording.call);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 0 || e.status === 401 || e.status >= 500)) break;
      }
      // read again: something may have been added while this one was being sent
      jobs = (await readQueue()).slice(1);
      writeQueue(jobs);
    }
  } finally {
    flushing = false;
  }
}
