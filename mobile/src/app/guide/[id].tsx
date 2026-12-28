// The course guide: what to say about a course, and a ready message to send. With a phone number it goes to that
// person on WhatsApp; otherwise the phone's share sheet opens.
import { Stack, useLocalSearchParams } from 'expo-router';
import { Share } from 'react-native';

import { Btn, Card, ErrorBox, H, Loading, Screen, T, useLoad } from '../../components/ui';
import { api } from '../../lib/api';
import { dialable, money, openLink, whatsappNumber } from '../../lib/data';

type Guide = {
  name: string; college: string | null; university: string | null; duration: string; fee_total: string | null; registration_fee: string | null;
  eligibility: string; class_mode: string; timings: string; sales_pitch: string; outcomes: string[];
  faqs: { question: string; answer: string }[]; brochures: { title: string; url: string }[];
  next_batch: { label: string; start_date: string } | null; whatsapp_text: string;
  fee_table: { periods: string[]; items: { name: string; amounts: string[]; optional: boolean }[]; period_totals: string[]; total: string } | null;
};

export default function CourseGuide() {
  const { id, phone } = useLocalSearchParams<{ id: string; phone?: string }>();
  const { data, error, loading } = useLoad(() => api<Guide>(`/api/courses/${id}/guide/`), String(id));
  const facts = data
    ? [
        ['Fee', data.fee_total ? money(data.fee_total) : ''],
        ['Pay to book', data.registration_fee ? money(data.registration_fee) : ''],
        ['Next batch', data.next_batch ? `${data.next_batch.label} (${new Date(data.next_batch.start_date).toLocaleDateString()})` : ''],
        ['Duration', data.duration],
        ['Classes', [data.class_mode, data.timings].filter(Boolean).join(' · ')],
        ['Eligibility', data.eligibility],
      ].filter(([, v]) => v)
    : [];

  return (
    <>
      <Stack.Screen options={{ title: data?.name || 'Course guide' }} />
      <Screen>
        <ErrorBox text={error} />
        {loading && !data ? <Loading /> : null}
        {data ? (
          <>
            <Card>
              <H>{data.name}</H>
              {data.college ? <T muted>{data.college}</T> : null}
              {data.university ? <T muted>{data.university}</T> : null}
              {data.sales_pitch ? <T bold>{data.sales_pitch}</T> : null}
              {facts.map(([label, value]) => <T key={label}>{label}: {value}</T>)}
            </Card>
            {dialable(phone) ? (
              <Btn title="Send on WhatsApp" onPress={() => whatsappNumber(phone!, data.whatsapp_text)} />
            ) : null}
            <Btn kind="ghost" title="Share the details" onPress={() => Share.share({ message: data.whatsapp_text })} />
            {data.fee_table ? (
              <Card>
                <H>Fees</H>
                {data.fee_table.periods.map((period, i) => (
                  <T key={period}>
                    {[`${period}: ${money(data.fee_table!.period_totals[i])}`, ...data.fee_table!.items.filter((item) => Number(item.amounts[i]))
                      .map((item) => `${item.name}${item.optional ? ' (optional)' : ''}: ${money(item.amounts[i])}`)].join('\n')}
                  </T>
                ))}
              </Card>
            ) : null}
            {data.outcomes.length ? (
              <Card>
                <H>Why this course</H>
                {data.outcomes.map((o) => <T key={o}>• {o}</T>)}
              </Card>
            ) : null}
            {data.faqs.map((f) => (
              <Card key={f.question}>
                <T bold>{f.question}</T>
                <T>{f.answer}</T>
              </Card>
            ))}
            {data.brochures.map((b) => <Btn key={b.url} kind="ghost" title={`Open ${b.title}`} onPress={() => openLink(b.url, 'Could not open the brochure.')} />)}
          </>
        ) : null}
      </Screen>
    </>
  );
}
