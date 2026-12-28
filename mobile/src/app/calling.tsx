// "Start calling": walks through the people to call today, one at a time: overdue follow-ups first, then follow-ups
// due today, then new leads nobody has called. After each call the person says how it went and the next one appears.
import { Stack, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import CallForm from '../components/CallForm';
import { type DayReminder } from '../components/rows';
import { Bar, Btn, Card, Empty, ErrorBox, Loading, Pill, Screen, Sheet, T, useLoad } from '../components/ui';
import { api } from '../lib/api';
import { callNumber, dialable, whatsappNumber } from '../lib/data';
import { rememberCall } from '../lib/pendingCall';
import { clock, colors, when } from '../lib/theme';

type Step = { leadId: number; name: string; phone: string | null; stage: string | null; why: string; tone: 'danger' | 'warn' | 'info'; note?: string };
type Day = { overdue: DayReminder[]; today: DayReminder[]; new_leads: { id: number; name: string; phone: string | null; stage_name: string | null; created_at: string }[] };

/** The calling order, one entry per lead, only people who can be dialled. */
function buildQueue(day: Day): Step[] {
  const seen = new Set<number>();
  const out: Step[] = [];
  const add = (step: Step) => {
    if (seen.has(step.leadId) || !dialable(step.phone)) return;
    seen.add(step.leadId);
    out.push(step);
  };
  day.overdue.forEach((r) => add({ leadId: r.lead_id, name: r.lead_name, phone: r.phone, stage: r.stage_name, why: `Follow-up overdue ${when(r.scheduled_at).replace(' ago', '')}`, tone: 'danger', note: r.note }));
  day.today.forEach((r) => add({ leadId: r.lead_id, name: r.lead_name, phone: r.phone, stage: r.stage_name, why: `Follow-up ${clock(r.scheduled_at)}`, tone: 'warn', note: r.note }));
  day.new_leads.forEach((l) => add({ leadId: l.id, name: l.name, phone: l.phone, stage: l.stage_name, why: 'New lead, not called yet', tone: 'info' }));
  return out;
}

export default function Calling() {
  const { data, error, loading } = useLoad(() => api<Day>('/api/my-day/'));
  return (
    <>
      <Stack.Screen options={{ title: 'Start calling' }} />
      <ErrorBox text={error} />
      {loading && !data ? <Loading /> : null}
      {data ? <Walk day={data} /> : null}
    </>
  );
}

function Walk({ day }: { day: Day }) {
  // The queue is fixed when the screen opens, so the order does not jump around while people work through it
  const [steps] = useState(() => buildQueue(day));
  const [index, setIndex] = useState(0);
  const [called, setCalled] = useState(0);
  const [logging, setLogging] = useState(false);
  const waiting = useRef(false);

  // Back from the phone app: ask how the call went
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && waiting.current) {
        waiting.current = false;
        setLogging(true);
      }
    });
    return () => sub.remove();
  }, []);

  const total = steps.length;
  const step = index < total ? steps[index] : null;
  const next = () => setIndex((i) => i + 1);

  const dial = () => {
    if (!step) return;
    waiting.current = true;
    rememberCall(step.leadId, step.name);
    callNumber(step.phone!);
  };

  const saved = () => {
    setLogging(false);
    setCalled((n) => n + 1);
    next();
  };

  return (
    <>
      <Screen>
        {!total ? <Empty text="Nobody is waiting for a call right now." /> : null}
        {total ? (
          <>
            <View style={{ gap: 6 }}>
              <T bold>{Math.min(index + 1, total)} of {total}</T>
              <Bar percent={(index / total) * 100} />
            </View>
            {step ? (
              <>
                <Card>
                  <T bold style={{ fontSize: 22 }}>{step.name}</T>
                  <T>{step.phone}</T>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                    <Pill text={step.why} tone={step.tone} />
                    {step.stage ? <Pill text={step.stage} tone="info" /> : null}
                  </View>
                  {step.note ? <T muted small>{step.note}</T> : null}
                </Card>
                <Btn title={`Call ${step.name.split(' ')[0]}`} onPress={dial} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}><Btn kind="ghost" title="WhatsApp" onPress={() => whatsappNumber(step.phone!)} /></View>
                  <View style={{ flex: 1 }}><Btn kind="ghost" title="Open lead" onPress={() => router.push(`/lead/${step.leadId}`)} /></View>
                </View>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}><Btn kind="ghost" title="I already called: log it" onPress={() => setLogging(true)} /></View>
                  <View style={{ flex: 1 }}><Btn kind="ghost" title="Skip" onPress={next} /></View>
                </View>
              </>
            ) : (
              <Card style={{ backgroundColor: colors.okBg }}>
                <T bold style={{ fontSize: 18 }}>That was everyone.</T>
                <T>{called} {called === 1 ? 'call' : 'calls'} logged out of {total}.</T>
                <Btn title="Back to My Day" onPress={() => router.back()} />
              </Card>
            )}
          </>
        ) : null}
      </Screen>
      <Sheet visible={logging && !!step} title={step ? `How did the call with ${step.name} go?` : ''} onClose={() => setLogging(false)}>
        {step ? <CallForm leadId={step.leadId} phone={step.phone} onDone={saved} /> : null}
      </Sheet>
    </>
  );
}
