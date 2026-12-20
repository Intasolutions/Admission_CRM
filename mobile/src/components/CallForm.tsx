// "How did the call go?": the outcome, an optional note and an optional next follow-up. Used on the lead page and in
// the Start-calling queue. Saving it also clears the "Update your last call" reminder for that lead.
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { api, errorText } from '../lib/api';
import { followUpChoices } from '../lib/data';
import { forgetCall } from '../lib/pendingCall';
import ProofPicker from './ProofPicker';
import { Btn, Chips, ErrorBox, Field, T } from './ui';

export const OUTCOMES = ['Spoke: interested', 'Spoke: needs time', 'No answer', 'Busy: call later', 'Not interested', 'Wrong number'];

export default function CallForm({ leadId, onDone }: { leadId: number; onDone: () => void }) {
  const [outcome, setOutcome] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [choices] = useState(followUpChoices);
  const [when_, setWhen] = useState<number | null>(null);
  const [proofCount, setProofCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    const text = [outcome, note.trim()].filter(Boolean).join(': ');
    if (!text) return setError('Choose how the call went or write a note.');
    setBusy(true);
    setError('');
    try {
      await api('/api/activities/', { method: 'POST', body: { lead: leadId, activity_type: 'call', note: text } });
    } catch (e) {
      setBusy(false);
      return setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    }
    await forgetCall(leadId);
    if (when_ !== null) {
      try {
        await api('/api/reminders/', { method: 'POST', body: { lead: leadId, scheduled_at: choices[when_].date.toISOString(), note: outcome || undefined } });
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
      <Chips items={OUTCOMES.map((o) => ({ label: o, value: o }))} value={outcome} onPick={setOutcome} />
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
