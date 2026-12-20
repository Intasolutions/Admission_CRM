// Every follow-up the person has, in three lists. There is no "mark done" here on purpose: a follow-up is finished
// by logging the call and setting the next one (the CRM's stage rules do not allow ticking it off directly).
import { View } from 'react-native';

import { ReminderRow, type DayReminder } from '../components/rows';
import { Empty, ErrorBox, H, Loading, Pill, Screen, T, useLoad } from '../components/ui';
import { api } from '../lib/api';

type Data = { overdue: DayReminder[]; today: DayReminder[]; later: DayReminder[]; later_total: number };

export default function FollowUps() {
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Data>('/api/my-followups/'));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <H right={<Pill text={`${data.overdue.length}`} tone={data.overdue.length ? 'danger' : 'neutral'} />}>Overdue</H>
          {data.overdue.length ? data.overdue.map((r) => <ReminderRow key={r.id} r={r} overdue />) : <Empty text="Nothing overdue. Well done." />}

          <H right={<Pill text={`${data.today.length}`} />}>Later today</H>
          {data.today.length ? data.today.map((r) => <ReminderRow key={r.id} r={r} />) : <Empty text="No more follow-ups for today." />}

          <H right={<Pill text={`${data.later_total}`} />}>Coming up</H>
          {data.later.length ? data.later.map((r) => <ReminderRow key={r.id} r={r} />) : <Empty text="No follow-ups are scheduled for later." />}
          {data.later_total > data.later.length ? (
            <View><T muted small style={{ textAlign: 'center' }}>Showing the next {data.later.length} of {data.later_total}.</T></View>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
