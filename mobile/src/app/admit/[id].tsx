// Admit a student: batch, fee and first payment. Once admitted, this shows the balance, the receipts and a way to
// record another payment.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';

import { Btn, Card, Chips, ErrorBox, Field, H, Loading, Screen, T, useLoad } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import { dialable, money, whatsappNumber } from '../../lib/data';

type Payment = { id: number; receipt_number: string; amount: string; mode: string; paid_on: string; cancelled: boolean };
type Admission = { id: number; number: string; course: string; batch: string | null; agreed_fee: string; paid: string; balance: string; balance_due_date: string | null; payments: Payment[] };
type State = {
  admission: Admission | null; course: string | null; standard_fee: string | null;
  batches: { id: number; name: string; start_date: string | null }[];
  can_admit: boolean; can_discount: boolean; can_collect: boolean;
};

const MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank'], ['cheque', 'Cheque']].map(([value, label]) => ({ value, label }));

export default function Admit() {
  const { id, phone, name } = useLocalSearchParams<{ id: string; phone?: string; name?: string }>();
  const { data, error, loading, silentReload } = useLoad(() => api<State>(`/api/leads/${id}/admission/`), String(id));
  const [batch, setBatch] = useState<number | null>(null);
  const [fee, setFee] = useState('');
  const [why, setWhy] = useState('');
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  const send = async (path: string, body: object) => {
    setBusy(true);
    setFailed('');
    try {
      await api(path, { method: 'POST', body });
      setAmount('');
      setReference('');
      silentReload();
    } catch (e) {
      setFailed(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const payment = { amount: amount.trim(), mode, reference: reference.trim() };
  const paymentFields = (
    <>
      <Field label="Amount received (₹)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Chips items={MODES} value={mode} onPick={setMode} />
      <Field label="Transaction number (optional)" value={reference} onChangeText={setReference} />
    </>
  );

  const a = data?.admission;
  const tell = (text: string) => (dialable(phone) ? whatsappNumber(phone!, text) : Share.share({ message: text }));
  const first = (name || '').split(' ')[0];

  return (
    <>
      <Stack.Screen options={{ title: a ? 'Fees' : 'Admit student' }} />
      <Screen>
        <ErrorBox text={error || failed} />
        {loading && !data ? <Loading /> : null}
        {a ? (
          <>
            <Card>
              <H>{a.number}</H>
              <T>{a.course}{a.batch ? ` · ${a.batch}` : ''}</T>
              <T>Agreed {money(a.agreed_fee)} · paid {money(a.paid)}</T>
              <T bold>Balance {money(a.balance)}{a.balance_due_date ? `, due ${a.balance_due_date}` : ''}</T>
            </Card>
            <Btn title="Send welcome on WhatsApp" onPress={() => tell(`Welcome ${first}! You are admitted to ${a.course}. Your admission number is ${a.number}.`)} />
            {a.payments.map((p) => (
              <Card key={p.id}>
                <T bold>{money(p.amount)} · {p.mode}{p.cancelled ? ' (cancelled)' : ''}</T>
                <T muted small>{p.receipt_number} · {p.paid_on}</T>
                {p.cancelled ? null : <Btn small kind="ghost" title="Send receipt" onPress={() => tell(`Receipt ${p.receipt_number}: we received ${money(p.amount)} on ${p.paid_on} for admission ${a.number}. Balance: ${money(a.balance)}.`)} />}
              </Card>
            ))}
            {data!.can_collect && Number(a.balance) > 0 ? (
              <Card>
                <H>Record a payment</H>
                {paymentFields}
                <Btn title="Save payment" busy={busy} disabled={!amount.trim()} onPress={() => send(`/api/admissions/${a.id}/payments/`, payment)} />
              </Card>
            ) : null}
          </>
        ) : data && !data.course ? (
          <T>Choose the course on the lead (web CRM) before admitting.</T>
        ) : data && data.can_admit ? (
          <>
            <Card>
              <H>{data.course}</H>
              <T>{data.standard_fee ? `Course fee ${money(data.standard_fee)}` : 'No course fee is set: write the agreed fee.'}</T>
            </Card>
            <T bold>Batch</T>
            <Chips items={[{ label: 'Decide later', value: 0 }, ...data.batches.map((b) => ({ label: b.name, value: b.id }))]} value={batch ?? 0} onPick={setBatch} />
            {data.can_discount || !data.standard_fee ? <Field label="Agreed fee (empty = course fee)" value={fee} onChangeText={setFee} keyboardType="decimal-pad" /> : null}
            {data.can_discount && fee ? <Field label="Why is the fee different?" value={why} onChangeText={setWhy} /> : null}
            <Field label="Balance due date (YYYY-MM-DD, optional)" value={due} onChangeText={setDue} />
            <Field label="Note for the academic team" value={note} onChangeText={setNote} multiline placeholder="Which batch timing suits them?" />
            <H>First payment (leave empty if not paid)</H>
            {paymentFields}
            <Btn title="Admit student" busy={busy} onPress={() => send(`/api/leads/${id}/admission/`, {
              batch: batch || null, agreed_fee: fee.trim(), discount_reason: why.trim(), balance_due_date: due.trim(),
              academic_note: note.trim(), payment: amount.trim() ? payment : null,
            })} />
          </>
        ) : data ? (
          <T>This student is not admitted yet.</T>
        ) : null}
      </Screen>
    </>
  );
}
