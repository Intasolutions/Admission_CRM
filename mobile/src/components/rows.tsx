import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';

import { callNumber, dialable, duePill, type Lead } from '../lib/data';
import { rememberCall } from '../lib/pendingCall';
import { clock, colors, when } from '../lib/theme';
import { Card, Pill, T } from './ui';

/** With `lead`, the phone remembers the call so "Update your last call" can ask how it went. */
export function CallButton({ phone, lead }: { phone?: string | null; lead?: { id: number; name: string } }) {
  if (!dialable(phone)) return null;
  const call = () => {
    if (lead) rememberCall(lead.id, lead.name);
    callNumber(phone!);
  };
  return (
    <Pressable onPress={call} style={{ backgroundColor: colors.okBg, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8 }} hitSlop={6}>
      <Text style={{ color: colors.ok, fontWeight: '700' }}>Call</Text>
    </Pressable>
  );
}

export function LeadRow({ lead, right }: { lead: Lead; right?: React.ReactNode }) {
  const due = duePill(lead.next_followup_at);
  return (
    <Card onPress={() => router.push(`/lead/${lead.id}`)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T bold>{lead.name}</T>
          <T muted small>
            {[lead.course_name, lead.campaign_name].filter(Boolean).join(' · ') || lead.pipeline_name}
          </T>
          <T muted small>{lead.phone || 'No phone'}</T>
        </View>
        {right ?? <CallButton phone={lead.phone} lead={lead} />}
      </View>
      <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {lead.stage_name ? <Pill text={lead.stage_name} tone="info" /> : null}
        {!lead.last_contacted_at ? <Pill text="Not called yet" tone="warn" /> : <Pill text={`Last contact ${when(lead.last_contacted_at)}`} />}
        {due ? <Pill text={due.text} tone={due.tone} /> : lead.is_at_risk ? <Pill text="No follow-up set" tone="danger" /> : null}
        {lead.assigned_to_name ? null : <Pill text="Unassigned" />}
      </View>
    </Card>
  );
}

export type DayReminder = { id: number; lead_id: number; lead_name: string; phone: string | null; stage_name: string | null; scheduled_at: string; note: string };

export function ReminderRow({ r, overdue }: { r: DayReminder; overdue?: boolean }) {
  return (
    <Card onPress={() => router.push(`/lead/${r.lead_id}`)} style={overdue ? { borderColor: '#fecaca' } : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T bold>{r.lead_name}</T>
          <T small color={overdue ? colors.danger : colors.muted}>
            {overdue ? `Overdue ${when(r.scheduled_at).replace(' ago', '')}` : clock(r.scheduled_at)}
          </T>
          {r.note ? <T muted small>{r.note}</T> : null}
        </View>
        <CallButton phone={r.phone} lead={{ id: r.lead_id, name: r.lead_name }} />
      </View>
      {r.stage_name ? <Pill text={r.stage_name} tone="info" /> : null}
    </Card>
  );
}
