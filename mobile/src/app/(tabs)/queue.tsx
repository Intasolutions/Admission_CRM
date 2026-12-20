import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { Btn, Empty, ErrorBox, Loading, Screen, T, useLoad } from '../../components/ui';
import { LeadRow } from '../../components/rows';
import { api, errorText } from '../../lib/api';
import { asList, type Lead } from '../../lib/data';

export default function Queue() {
  const { data, error, loading, refreshing, reload, silentReload } = useLoad(() =>
    api('/api/leads/', { query: { assigned_to: 'unassigned', page_size: 40, exclude_final: 'true' } }).then((d) => asList<Lead>(d)),
  );
  const [busyId, setBusyId] = useState<number | null>(null);

  const claim = async (lead: Lead) => {
    setBusyId(lead.id);
    try {
      await api(`/api/leads/${lead.id}/claim/`, { method: 'POST' });
      router.push(`/lead/${lead.id}`);
    } catch (e) {
      Alert.alert('Could not claim', errorText((e as { data?: unknown }).data, (e as Error).message));
      silentReload();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <T muted>Leads nobody owns yet. Claim one to make it yours, then call it.</T>
      <ErrorBox text={error} />
      {loading ? <Loading /> : null}
      {data && !data.length ? <Empty text="The queue is empty. Good work." /> : null}
      {data?.map((lead) => (
        <LeadRow key={lead.id} lead={lead} right={<Btn small title="Claim" onPress={() => claim(lead)} busy={busyId === lead.id} />} />
      ))}
    </Screen>
  );
}
