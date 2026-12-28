import { router } from 'expo-router';
import { useEffect } from 'react';
import { View } from 'react-native';

import { Bar, Btn, Card, Empty, ErrorBox, H, Loading, Pill, Screen, T, useLoad } from '../../components/ui';
import PendingCallBanner from '../../components/PendingCallBanner';
import { LeadRow, ReminderRow, type DayReminder } from '../../components/rows';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { talkTime, type Lead } from '../../lib/data';
import { available, flushQueue } from '../../lib/calls';
import { scheduleReminders } from '../../lib/notifications';
import { colors } from '../../lib/theme';

type Target = { kind: string; label: string; period: string; period_label: string; target: number; done: number; percent: number };
type Day = {
  overdue: DayReminder[];
  today: DayReminder[];
  upcoming_count: number;
  new_leads: Pick<Lead, 'id' | 'name' | 'phone' | 'stage_name' | 'created_at'>[];
  queue: number;
  calls_today: number;
  answered_today: number;
  talk_seconds_today: number;
  targets: Target[];
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function MyDay() {
  const { me } = useAuth();
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Day>('/api/my-day/'));

  // Alerts for the follow-ups still to come today, set again every time this screen loads
  useEffect(() => {
    if (!data) return;
    scheduleReminders(data.today);
    flushQueue(); // calls and recordings saved without a signal
  }, [data]);

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <View>
        <T bold style={{ fontSize: 22 }}>{greeting()}{me?.first_name ? `, ${me.first_name}` : ''}</T>
        <T muted>{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</T>
      </View>
      <ErrorBox text={error} />
      <PendingCallBanner onUpdate={(call) => router.push(`/lead/${call.leadId}`)} />
      {loading ? <Loading /> : null}
      {data ? (
        <>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
              <Stat n={data.overdue.length} label="Overdue" color={data.overdue.length ? colors.danger : colors.text} />
              <Stat n={data.today.length} label="Due today" />
              <Stat n={data.calls_today} label="Calls today" />
            </View>
            {data.calls_today ? <T muted small style={{ textAlign: 'center' }}>{data.answered_today} answered · {talkTime(data.talk_seconds_today)} talking</T> : null}
          </Card>

          {data.overdue.length + data.today.length + data.new_leads.length > 0 ? (
            <Btn title={`Start calling (${new Set([...data.overdue.map((r) => r.lead_id), ...data.today.map((r) => r.lead_id), ...data.new_leads.map((l) => l.id)]).size})`} onPress={() => router.push('/calling')} />
          ) : null}

          {data.targets.length ? (
            <Card>
              <H>Targets</H>
              {data.targets.map((t) => (
                <View key={`${t.kind}${t.period}`} style={{ gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <T small>{t.label} {t.period_label}</T>
                    <T small bold>{t.done} / {t.target}</T>
                  </View>
                  <Bar percent={t.percent} />
                </View>
              ))}
            </Card>
          ) : null}

          {data.queue > 0 ? (
            <Card onPress={() => router.push('/(tabs)/queue')} style={{ backgroundColor: colors.warnBg, borderColor: '#fde68a' }}>
              <T bold>{data.queue} new {data.queue === 1 ? 'lead is' : 'leads are'} waiting in the queue</T>
              <T small muted>Tap to claim one before someone else does.</T>
            </Card>
          ) : null}

          {data.overdue.length ? (
            <>
              <H right={<Pill text={`${data.overdue.length}`} tone="danger" />}>Overdue follow-ups</H>
              {data.overdue.map((r) => <ReminderRow key={r.id} r={r} overdue />)}
            </>
          ) : null}

          <H right={<Pill text={`${data.today.length}`} />}>Due today</H>
          {data.today.length ? data.today.map((r) => <ReminderRow key={r.id} r={r} />) : <Empty text="No follow-ups left for today." />}

          {data.new_leads.length ? (
            <>
              <H>New leads to call first</H>
              {data.new_leads.map((l) => <LeadRow key={l.id} lead={l as Lead} />)}
            </>
          ) : null}

          <Btn kind="ghost" title={data.upcoming_count ? `All follow-ups (${data.upcoming_count} more later)` : 'All follow-ups'} onPress={() => router.push('/followups')} />
          <Btn kind="ghost" title="Call lists" onPress={() => router.push('/calllists')} />
          {available ? <Btn kind="ghost" title="Calls from this phone" onPress={() => router.push('/phonecalls')} /> : null}
          <Btn kind="ghost" title="Recent calls" onPress={() => router.push('/calls')} />
        </>
      ) : null}
    </Screen>
  );
}

function Stat({ n, label, color }: { n: number; label: string; color?: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <T bold style={{ fontSize: 26, color: color || colors.text }}>{n}</T>
      <T muted small>{label}</T>
    </View>
  );
}
