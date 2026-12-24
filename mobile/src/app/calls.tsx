// Recent calls: the latest calls logged, with today's numbers. People who see the whole team can switch to everybody's.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Card, Chips, Empty, ErrorBox, Loading, Pill, Screen, T, useLoad } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { callLine, talkTime, type CallDetails } from '../lib/data';
import { clock } from '../lib/theme';

type Call = CallDetails & { id: number; lead_id: number; lead_name: string; user_name: string; timestamp: string; note: string };
type Data = { today: { calls: number; answered: number; talk_seconds: number }; calls: Call[] };

export default function RecentCalls() {
  const { can } = useAuth();
  const [team, setTeam] = useState(false);
  // The server refuses the team list to anyone who cannot see every lead
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Data>('/api/recent-calls/', { query: team ? { team: '1' } : {} }), String(team));

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      {can('reports.view') ? <Chips items={[{ label: 'My calls', value: false }, { label: 'Everyone', value: true }]} value={team} onPick={setTeam} /> : null}
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <Card>
            <T bold>Today: {data.today.calls} {data.today.calls === 1 ? 'call' : 'calls'}, {data.today.answered} answered, {talkTime(data.today.talk_seconds)} talking</T>
          </Card>
          {data.calls.length ? (
            data.calls.map((c) => (
              <Card key={c.id} onPress={() => router.push(`/lead/${c.lead_id}`)}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <T bold style={{ flex: 1 }}>{c.lead_name}</T>
                  <T small muted>{clock(c.timestamp)}</T>
                </View>
                {callLine(c) ? <Pill text={callLine(c)} tone={c.call_status === 'connected' ? 'ok' : 'neutral'} /> : null}
                <T small>{c.note}</T>
                {team ? <T small muted>{c.user_name}</T> : null}
              </Card>
            ))
          ) : (
            <Empty text="No calls have been logged yet." />
          )}
        </>
      ) : null}
    </Screen>
  );
}
