// "How did the call go?": the outcome, an optional note and an optional next follow-up. Used on the lead page and in
// the Start-calling queue. Saving it also clears the "Update your last call" reminder for that lead.
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

import { api, errorText } from '../lib/api';
import { CALL_OUTCOMES, followUpChoices } from '../lib/data';
import { callWith, saveCall, sendRecording, type DeviceCall } from '../lib/calls';
import { forgetCall, pendingCall } from '../lib/pendingCall';
import ProofPicker from './ProofPicker';
import { Btn, Chips, ErrorBox, Field, T } from './ui';

export default function CallForm({ leadId, phone, onDone }: { leadId: number; phone?: string | null; onDone: () => void }) {
  const [outcome, setOutcome] = useState<string | null>(null);
  const [direction, setDirection] = useState('outgoing');
  const [minutes, setMinutes] = useState('');
  const [note, setNote] = useState('');
  const [choices] = useState(followUpChoices);
  const [when_, setWhen] = useState<number | null>(null);
  const [proofCount, setProofCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [found, setFound] = useState<DeviceCall | null>(null);

  // In the installed app, the call just made is read from the phone: who called and for how long
  useEffect(() => {
    let alive = true;
    (async () => {
      if (!phone) return;
      const started = await pendingCall();
      const call = await callWith(phone, started && started.leadId === leadId ? started.at - 60000 : Date.now() - 15 * 60000);
      if (!alive || !call) return;
      setFound(call);
      setDirection(call.type === 'outgoing' ? 'outgoing' : 'incoming');
      if (call.duration > 0) setMinutes(String(Math.max(0.1, Math.round(call.duration / 6) / 10)));
      else setOutcome('no_answer');
    })();
    return () => {
      alive = false;
    };
  }, [leadId, phone]);

  const picked = CALL_OUTCOMES.find((o) => o.value === outcome);
  const label = picked?.label;

  const save = async () => {
    const text = [label, note.trim()].filter(Boolean).join(': ');
    if (!text) return setError('Choose how the call went or write a note.');
    // Talk time only for an answered call; some phones type a comma for the decimal point
    const typed = picked?.answered ? minutes.trim().replace(',', '.') : '';
    const talked = typed ? Number(typed) : 0;
    if (!Number.isFinite(talked) || talked < 0 || talked > 360) return setError('Write the minutes as a number, for example 3.');
    setBusy(true);
    setError('');
    try {
      await saveCall({
        lead: leadId,
        activity_type: 'call',
        note: text,
        call_direction: direction,
        call_outcome: outcome || undefined,
        call_duration: talked ? Math.round(talked * 60) : undefined,
        device_call_id: found?.id,
      });
      // The recording, if the phone made one, goes up without making the person wait
      if (found && picked?.answered) sendRecording(leadId, found);
    } catch (e) {
      setBusy(false);
      return setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    }
    await forgetCall(leadId);
    if (when_ !== null) {
      try {
        await api('/api/reminders/', { method: 'POST', body: { lead: leadId, scheduled_at: choices[when_].date.toISOString(), note: label } });
      } catch (e) {
        setBusy(false);
        Alert.alert('Call saved, follow-up not saved', errorText((e as { data?: unknown }).data, (e as Error).message));
        return onDone();
      }
    }
    setBusy(false);
    onDone();
  };

  return (
    <>
      <Chips items={[{ label: 'I called', value: 'outgoing' }, { label: 'They called', value: 'incoming' }]} value={direction} onPick={setDirection} />
      <Chips items={CALL_OUTCOMES} value={outcome} onPick={setOutcome} />
      {picked?.answered ? <Field label="Minutes talked (optional)" value={minutes} onChangeText={setMinutes} keyboardType="decimal-pad" placeholder="For example 3" /> : null}
      <Field label="Note (optional)" value={note} onChangeText={setNote} multiline placeholder="What was said?" />
      <View style={{ gap: 6 }}>
        <T bold>Next follow-up (optional)</T>
        <Chips items={choices.map((c, i) => ({ label: c.label, value: i }))} value={when_} onPick={(v) => setWhen(when_ === v ? null : v)} />
      </View>
      {when_ !== null ? <ProofPicker leadId={leadId} count={proofCount} onAdded={() => setProofCount((n) => n + 1)} /> : null}
      <ErrorBox text={error} />
      <Btn title="Save call" onPress={save} busy={busy} />
    </>
  );
}
