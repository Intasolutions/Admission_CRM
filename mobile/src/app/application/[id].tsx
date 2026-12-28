// The application form of an enquiry: send the link on WhatsApp, or fill it in for them.
import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';

import { Btn, Card, ErrorBox, Field, Loading, Screen, T, useLoad } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dialable, whatsappNumber } from '../../lib/data';

type State = {
  exists: boolean; link: string | null; submitted_at: string | null; filled_by: string | null;
  questions: { key: string; label: string; required: boolean; type: string }[]; answers: Record<string, string>;
};

export default function Application() {
  const { id, phone, name } = useLocalSearchParams<{ id: string; phone?: string; name?: string }>();
  const { can } = useAuth();
  const { data, error, loading, setData } = useLoad(() => api<State>(`/api/leads/${id}/application/`), String(id));
  const [answers, setAnswers] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');

  const post = async (body: object) => {
    setBusy(true);
    setFailed('');
    try {
      const next = await api<State>(`/api/leads/${id}/application/`, { method: 'POST', body });
      setData(next);
      return next;
    } catch (e) {
      setFailed(errorText((e as { data?: unknown }).data, (e as Error).message));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const state = data?.exists ? data : await post({});
    if (!state?.link) return;
    const message = `Hello ${(name || '').split(' ')[0]}, please fill in your application form: ${state.link}`;
    if (dialable(phone)) whatsappNumber(phone!, message);
    else Share.share({ message });
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Application form' }} />
      <Screen>
        <ErrorBox text={error || failed} />
        {loading && !data ? <Loading /> : null}
        {data ? (
          <>
            <T bold>{data.submitted_at ? `Filled in by ${data.filled_by}` : 'Not filled in yet'}</T>
            {data.submitted_at ? (
              data.questions.filter((q) => data.answers[q.key]).map((q) => (
                <Card key={q.key}>
                  <T muted small>{q.label}</T>
                  <T>{data.answers[q.key]}</T>
                </Card>
              ))
            ) : can('activities.create') ? (
              answers === null ? (
                <>
                  <Btn title="Send the link" onPress={send} busy={busy} />
                  <Btn kind="ghost" title="Fill it in now" onPress={() => setAnswers(data.answers)} />
                </>
              ) : (
                <>
                  {data.questions.map((q) => (
                    <Field
                      key={q.key}
                      label={`${q.label}${q.required ? ' *' : ''}${q.type === 'date' ? ' (YYYY-MM-DD)' : ''}`}
                      value={answers[q.key] || ''}
                      multiline={q.type === 'longtext'}
                      keyboardType={q.type === 'tel' ? 'phone-pad' : 'default'}
                      onChangeText={(v) => setAnswers({ ...answers, [q.key]: v })}
                    />
                  ))}
                  <Btn title="Save the application" busy={busy} onPress={async () => { if (await post({ answers })) setAnswers(null); }} />
                </>
              )
            ) : null}
          </>
        ) : null}
      </Screen>
    </>
  );
}
