// Admitted students who still owe part of their fee, with a ready WhatsApp reminder.
import { router } from 'expo-router';
import { Share } from 'react-native';

import { Btn, Card, Empty, ErrorBox, Loading, Pill, Screen, T, useLoad } from '../components/ui';
import { api } from '../lib/api';
import { dialable, money, whatsappNumber } from '../lib/data';

type Row = { id: number; lead_id: number; lead_name: string; number: string; course: string; balance: string; balance_due_date: string | null; overdue: boolean; phone: string | null; reminder_text: string };

export default function Fees() {
  const { data, error, loading, refreshing, reload } = useLoad(() => api<Row[]>('/api/admissions/'));
  return (
    <Screen onRefresh={reload} refreshing={refreshing}>
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data && !data.length ? <Empty text="No fee is pending." /> : null}
      {data?.map((r) => (
        <Card key={r.id} onPress={() => router.push({ pathname: '/admit/[id]', params: { id: String(r.lead_id), name: r.lead_name, phone: r.phone || '' } })}>
          <T bold>{r.lead_name} · {money(r.balance)}</T>
          <T muted small>{r.number} · {r.course}</T>
          {r.balance_due_date ? <Pill text={`Due ${r.balance_due_date}`} tone={r.overdue ? 'danger' : 'neutral'} /> : null}
          <Btn small kind="ghost" title="Send reminder" onPress={() => (dialable(r.phone) ? whatsappNumber(r.phone!, r.reminder_text) : Share.share({ message: r.reminder_text }))} />
        </Card>
      ))}
    </Screen>
  );
}
