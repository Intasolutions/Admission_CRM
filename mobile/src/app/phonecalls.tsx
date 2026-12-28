// Calls in the phone's log, with leads, that are not saved in the CRM yet (including incoming and missed ones).
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { Btn, Card, Empty, ErrorBox, Loading, Screen, T, useLoad } from '../components/ui';
import { api, errorText } from '../lib/api';
import { allowCallLog, available, flushQueue, queued, recentDeviceCalls, saveCall, sendRecording, type DeviceCall } from '../lib/calls';
import { talkTime } from '../lib/data';
import { clock } from '../lib/theme';

type Row = { call: DeviceCall; leadId: number; name: string };

const WINDOW = 3 * 24 * 3600 * 1000;

async function load(): Promise<{ allowed: boolean; rows: Row[]; waiting: number }> {
  await flushQueue();
  const allowed = await allowCallLog(false);
  if (!allowed) return { allowed, rows: [], waiting: await queued() };
  const calls = await recentDeviceCalls(Date.now() - WINDOW);
  const matched = calls.length
    ? await api<Record<string, { lead_id: number; name: string }>>('/api/match-phones/', { method: 'POST', body: { numbers: [...new Set(calls.map((c) => c.number))] } })
    : {};
  // Already saved: the server keeps the phone's id of each call it has
  const logged = new Set((await api<{ device_ids: string[] }>('/api/recent-calls/')).device_ids);
  const rows = calls
    .filter((c) => matched[c.number] && !logged.has(c.id))
    .map((call) => ({ call, leadId: matched[call.number].lead_id, name: matched[call.number].name }));
  return { allowed, rows, waiting: await queued() };
}

export default function PhoneCalls() {
  const { data, error, loading, refreshing, reload, silentReload } = useLoad(load);
  const [busy, setBusy] = useState('');

  const log = async ({ call, leadId }: Row) => {
    setBusy(call.id);
    const answered = call.duration > 0 && call.type !== 'missed';
    try {
      await saveCall({
        lead: leadId,
        activity_type: 'call',
        note: call.type === 'missed' ? 'Missed call' : answered ? 'Spoke on the phone' : 'No answer',
        call_direction: call.type === 'outgoing' ? 'outgoing' : 'incoming',
        call_status: call.type === 'missed' ? 'missed' : answered ? 'connected' : 'no_answer',
        call_duration: answered ? Math.round(call.duration) : undefined,
        device_call_id: call.id,
      });
      if (answered) await sendRecording(leadId, call);
      silentReload();
    } catch (e) {
      Alert.alert('Not saved', errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy('');
    }
  };

  if (!available) return <Screen><Empty text="Reading the call log needs the installed version of the app (not Expo Go). See the read-me of the app." /></Screen>;
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data?.waiting ? <T muted>{data.waiting} waiting to be sent when there is a signal.</T> : null}
      {data && !data.allowed ? <Btn title="Allow reading the call log" onPress={async () => { await allowCallLog(true); silentReload(); }} /> : null}
      {data?.allowed && !data.rows.length ? <Empty text="Every recent call with a lead is saved." /> : null}
      {data?.rows.map((r) => (
        <Card key={r.call.id} onPress={() => router.push(`/lead/${r.leadId}`)}>
          <T bold>{r.name}</T>
          <T muted small>{r.call.type === 'missed' ? 'Missed' : r.call.type === 'incoming' ? 'Incoming' : 'Outgoing'} · {r.call.duration ? talkTime(r.call.duration) : 'not answered'} · {clock(new Date(r.call.date).toISOString())}</T>
          <Btn small title="Save this call" busy={busy === r.call.id} onPress={() => log(r)} />
        </Card>
      ))}
    </Screen>
  );
}
