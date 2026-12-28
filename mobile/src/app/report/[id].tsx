// The manager's report on one counsellor for this month.
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Bar, Btn, Card, Empty, ErrorBox, H, Loading, Screen, T, useLoad } from '../../components/ui';
import { api } from '../../lib/api';
import { callLine, talkTime, type CallDetails } from '../../lib/data';
import { clock } from '../../lib/theme';

type Call = CallDetails & { id: number; lead_id: number; lead_name: string; timestamp: string; note: string };
type Report = {
  name: string; open_leads: number; reached: number; not_reached: number; calls: number; answered: number;
  answered_percent: number; talk_seconds: number; followups: number; followups_overdue: number;
  admissions: number; admission_target: number | null; longest_calls: Call[]; recent_calls: Call[];
};

export default function CounsellorReport() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Report>(`/api/team-report/${id}/`), String(id));

  const calls = (rows: Call[]) =>
    rows.length ? rows.map((c) => (
      <Card key={c.id} onPress={() => router.push(`/lead/${c.lead_id}`)}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <T bold style={{ flex: 1 }}>{c.lead_name}</T>
          <T small muted>{clock(c.timestamp)}</T>
        </View>
        {callLine(c) ? <T small muted>{callLine(c)}</T> : null}
        <T small>{c.note}</T>
      </Card>
    )) : <Empty text="No calls this month." />;

  const line = (label: string, value: string | number) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <T muted>{label}</T>
      <T bold>{value}</T>
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: data?.name || 'Counsellor' }} />
      <Screen onRefresh={reload} refreshing={refreshing}>
        <ErrorBox text={error} />
        {loading && !data ? <Loading /> : null}
        {data ? (
          <>
            <Card>
              <H>This month</H>
              {line('Admissions', data.admission_target ? `${data.admissions} of ${data.admission_target}` : data.admissions)}
              {data.admission_target ? <Bar percent={(data.admissions * 100) / data.admission_target} /> : null}
              {line('Calls', data.calls)}
              {line('Answered', `${data.answered} (${data.answered_percent}%)`)}
              {line('Talk time', talkTime(data.talk_seconds))}
              {line('Follow-ups set', data.followups)}
            </Card>
            <Card>
              <H>Open leads now</H>
              {line('Open', data.open_leads)}
              {line('Reached on the phone', data.reached)}
              {line('Not reached yet', data.not_reached)}
              {line('Overdue follow-ups', data.followups_overdue)}
              <Btn kind="ghost" title="See their leads" onPress={() => router.push({ pathname: '/(tabs)/leads', params: { assigned: String(id) } })} />
            </Card>
            <H>Longest calls</H>
            {calls(data.longest_calls)}
            <H>Latest calls</H>
            {calls(data.recent_calls)}
          </>
        ) : null}
      </Screen>
    </>
  );
}
