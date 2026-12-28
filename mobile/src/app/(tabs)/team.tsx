import { router } from 'expo-router';
import { View } from 'react-native';

import { Bar, Btn, Card, Empty, ErrorBox, H, Loading, Pill, Screen, T, useLoad } from '../../components/ui';
import { api } from '../../lib/api';
import { talkTime } from '../../lib/data';
import { colors } from '../../lib/theme';

type Person = {
  id: number;
  name: string;
  open_leads: number;
  untouched_leads: number;
  overdue_followups: number;
  calls_today: number;
  answered_today: number;
  talk_seconds_today: number;
  followups_today: number;
  handoffs_this_month: number;
  targets: { kind: string; label: string; period: string; period_label: string; target: number; done: number; percent: number }[];
};
type Team = { queue: { waiting: number; oldest_waiting_hours: number }; people: Person[] };

export default function TeamTab() {
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Team>('/api/team-activity/'));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading ? <Loading /> : null}
      {data ? (
        <>
          <Card style={data.queue.waiting ? { backgroundColor: colors.warnBg } : undefined}>
            <H>Shared queue</H>
            <T>{data.queue.waiting} waiting{data.queue.waiting ? `, the oldest for ${data.queue.oldest_waiting_hours} hours` : ''}</T>
          </Card>
          <Btn kind="ghost" title="Call lists" onPress={() => router.push('/calllists')} />
          <Btn kind="ghost" title="Recent calls" onPress={() => router.push('/calls')} />
          {!data.people.length ? <Empty text="No active sales people found." /> : null}
          {data.people.map((p) => (
            <Card key={p.id} onPress={() => router.push(`/report/${p.id}`)}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <T bold>{p.name}</T>
                {p.overdue_followups ? <Pill text={`${p.overdue_followups} overdue`} tone="danger" /> : <Pill text="On track" tone="ok" />}
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Mini n={p.open_leads} label="Open" />
                <Mini n={p.untouched_leads} label="Not called" warn={p.untouched_leads > 0} />
                <Mini n={p.calls_today} label="Calls today" />
                <Mini n={p.followups_today} label="Follow-ups set" />
                <Mini n={p.handoffs_this_month} label="Handed off (month)" />
              </View>
              {p.calls_today ? <T small muted>Today: {p.answered_today} answered, {talkTime(p.talk_seconds_today)} talking</T> : null}
              {p.targets.map((t) => (
                <View key={`${t.kind}${t.period}`} style={{ gap: 3 }}>
                  <T small muted>{t.label} {t.period_label}: {t.done} of {t.target}</T>
                  <Bar percent={t.percent} />
                </View>
              ))}
            </Card>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function Mini({ n, label, warn }: { n: number; label: string; warn?: boolean }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <T bold style={{ fontSize: 18, color: warn ? colors.warn : colors.text }}>{n}</T>
      <T muted small style={{ textAlign: 'center', fontSize: 11 }}>{label}</T>
    </View>
  );
}
