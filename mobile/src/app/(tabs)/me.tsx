import { router } from 'expo-router';
import { View } from 'react-native';

import { Btn, Card, Empty, ErrorBox, H, Loading, Pill, Screen, T, useLoad } from '../../components/ui';
import { api, getServer } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { available } from '../../lib/calls';
import { money } from '../../lib/data';
import { clock } from '../../lib/theme';

type Entry = { id: number; lead_name?: string; role_label?: string; amount: string; status: string; status_label?: string; created_at?: string };
type Receipt = { id: number; total: string; paid_on?: string; reference?: string };
type Mine = { payable: string; paid: string; waiting_for_allocation: number; entries: Entry[]; receipts: Receipt[] };

const TONE: Record<string, 'ok' | 'warn' | 'neutral'> = { payable: 'warn', settled: 'ok' };

export default function Me() {
  const { me, can, logout } = useAuth();
  const allowed = can('incentives.view_own');
  const { data, error, loading, refreshing, reload } = useLoad(() => (allowed ? api<Mine>('/api/incentives/my/') : Promise.resolve(null)), String(allowed));

  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <Card>
        <T bold style={{ fontSize: 18 }}>{[me?.first_name, me?.last_name].filter(Boolean).join(' ') || me?.username}</T>
        <T muted>{me?.role} · {me?.username}</T>
      </Card>

      {allowed ? (
        <>
          <ErrorBox text={error} />
          {loading ? <Loading /> : null}
          {data ? (
            <>
              <Card>
                <H>My earnings</H>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', paddingVertical: 8 }}>
                  <View style={{ alignItems: 'center' }}>
                    <T bold style={{ fontSize: 24 }}>{money(data.payable)}</T>
                    <T muted small>Waiting to be paid</T>
                  </View>
                  <View style={{ alignItems: 'center' }}>
                    <T bold style={{ fontSize: 24 }}>{money(data.paid)}</T>
                    <T muted small>Paid so far</T>
                  </View>
                </View>
                {data.waiting_for_allocation ? <T small muted>{data.waiting_for_allocation} share(s) wait for Admin to decide who earns them.</T> : null}
              </Card>
              <H>Recent entries</H>
              {data.entries.length ? (
                data.entries.slice(0, 30).map((e) => (
                  <Card key={e.id}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <T bold>{e.lead_name || 'Admission'}</T>
                      <T bold>{money(e.amount)}</T>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <T small muted>{[e.role_label, e.created_at ? clock(e.created_at) : ''].filter(Boolean).join(' · ')}</T>
                      <Pill text={e.status_label || e.status.replace('_', ' ')} tone={TONE[e.status] || 'neutral'} />
                    </View>
                  </Card>
                ))
              ) : (
                <Empty text="No earnings yet. They appear when one of your admissions converts." />
              )}
            </>
          ) : null}
        </>
      ) : null}

      {can('fees.collect') ? <Btn kind="ghost" title="Fee balances" onPress={() => router.push('/fees')} /> : null}
      {available ? <Btn kind="ghost" title="Call recordings" onPress={() => router.push('/recording')} /> : null}
      <Btn kind="ghost" title="Course guides" onPress={() => router.push('/guides')} />

      <Card>
        <H>Account</H>
        <T muted small>Server: {getServer()}</T>
        <Btn title="Sign out" kind="ghost" onPress={logout} />
      </Card>
    </Screen>
  );
}
