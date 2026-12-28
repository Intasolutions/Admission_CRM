// Call lists: the lists a manager gave this person (managers see everybody's), with how far along each one is.
import { router } from 'expo-router';
import { View } from 'react-native';

import { Bar, Card, Empty, ErrorBox, Loading, Screen, T, useLoad } from '../components/ui';
import { api } from '../lib/api';

export type CallListHead = { id: number; name: string; note: string; assigned_to_name: string; created_by_name: string | null; total: number; done: number };

export default function CallLists() {
  const { data, error, loading, refreshing, reload } = useLoad(() => api<CallListHead[]>('/api/call-lists/'));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data && !data.length ? <Empty text="No call lists yet. A manager makes them on the web CRM." /> : null}
      {data?.map((l) => (
        <Card key={l.id} onPress={() => router.push(`/calllist/${l.id}`)}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <T bold style={{ flex: 1 }}>{l.name}</T>
            <T bold>{l.done} of {l.total}</T>
          </View>
          <T muted small>For {l.assigned_to_name}{l.created_by_name ? ` · from ${l.created_by_name}` : ''}</T>
          {l.note ? <T small>{l.note}</T> : null}
          <Bar percent={l.total ? (l.done * 100) / l.total : 0} />
        </Card>
      ))}
    </Screen>
  );
}
