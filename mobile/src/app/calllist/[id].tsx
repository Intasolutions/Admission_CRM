// One call list: To call / Done / All. Saving how a call went ticks the lead off (the server does that), and the box
// can also be ticked by hand.
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';

import CallForm from '../../components/CallForm';
import { CallButton } from '../../components/rows';
import { Bar, Card, Chips, Empty, ErrorBox, Loading, Pill, Screen, Sheet, T, useLoad } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { colors } from '../../lib/theme';

type Item = { id: number; lead_id: number; name: string; phone: string | null; stage_name: string | null; done_at: string | null };
type Data = { id: number; name: string; note: string; total: number; done: number; items: Item[] };

export default function CallListPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAuth();
  const [tab, setTab] = useState('todo');
  const [logging, setLogging] = useState<Item | null>(null);
  const { data, error, loading, refreshing, reload, silentReload } = useLoad(() => api<Data>(`/api/call-lists/${id}/`), String(id));

  const tick = async (item: Item) => {
    try {
      await api(`/api/call-lists/${id}/items/${item.id}/`, { method: 'POST', body: { done: !item.done_at } });
      silentReload();
    } catch (e) {
      Alert.alert('Not saved', errorText((e as { data?: unknown }).data, (e as Error).message));
    }
  };

  const items = data?.items.filter((i) => tab === 'all' || (tab === 'done') === !!i.done_at) ?? [];
  return (
    <>
      <Stack.Screen options={{ title: data?.name || 'Call list' }} />
      <Screen onRefresh={reload} refreshing={refreshing}>
        <ErrorBox text={error} />
        {loading && !data ? <Loading /> : null}
        {data ? (
          <>
            <T bold>{data.done} of {data.total} done</T>
            <Bar percent={data.total ? (data.done * 100) / data.total : 0} />
            {data.note ? <T muted>{data.note}</T> : null}
            <Chips items={[{ label: 'To call', value: 'todo' }, { label: 'Done', value: 'done' }, { label: 'All', value: 'all' }]} value={tab} onPick={setTab} />
            {!items.length ? <Empty text={tab === 'todo' ? 'Everyone on this list is done.' : 'Nothing here yet.'} /> : null}
            {items.map((i) => (
              <Card key={i.id} onPress={() => router.push(`/lead/${i.lead_id}`)}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Pressable onPress={() => tick(i)} hitSlop={10} accessibilityRole="checkbox" accessibilityState={{ checked: !!i.done_at }} accessibilityLabel={`Done: ${i.name}`}>
                    <Text style={{ fontSize: 24, color: i.done_at ? colors.ok : colors.muted }}>{i.done_at ? '☑' : '☐'}</Text>
                  </Pressable>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T bold>{i.name}</T>
                    <T muted small>{i.phone || 'No phone'}</T>
                    {i.stage_name ? <Pill text={i.stage_name} tone="info" /> : null}
                  </View>
                  <CallButton phone={i.phone} lead={{ id: i.lead_id, name: i.name }} />
                </View>
                {can('activities.create') && !i.done_at ? (
                  <Pressable onPress={() => setLogging(i)} hitSlop={6}>
                    <Text style={{ color: colors.primary, fontWeight: '700' }}>Log how the call went</Text>
                  </Pressable>
                ) : null}
              </Card>
            ))}
          </>
        ) : null}
      </Screen>
      <Sheet visible={!!logging} title={logging ? `How did the call with ${logging.name} go?` : ''} onClose={() => setLogging(null)}>
        {logging ? <CallForm leadId={logging.lead_id} phone={logging.phone} onDone={() => { setLogging(null); silentReload(); }} /> : null}
      </Sheet>
    </>
  );
}
