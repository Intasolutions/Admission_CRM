import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, Text, View } from 'react-native';

import CallForm from '../../components/CallForm';
import PendingCallBanner from '../../components/PendingCallBanner';
import ProofPicker from '../../components/ProofPicker';
import { Btn, Card, Chips, Empty, ErrorBox, Field, H, Loading, Pill, Screen, Sheet, T, useLoad } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { EXIT_KINDS, asList, callLine, callNumber, dialable, duePill, followUpChoices, smsNumber, talkTime, whatsappNumber, type CallDetails, type Lead, type Reminder, type Stage } from '../../lib/data';
import { rememberCall } from '../../lib/pendingCall';
import { clock, colors, when } from '../../lib/theme';

type Activity = CallDetails & { id: number; activity_type: string; note: string; user_name: string; timestamp: string };
type Doc = { id: number; file_name: string; category: string; user_name: string; uploaded_at: string };
type Bundle = { lead: Lead; stages: Stage[]; reminders: Reminder[]; activities: Activity[]; documents: Doc[] };
type SheetName = 'call' | 'whatsapp' | 'stage' | 'followup' | 'proof' | 'lost' | null;

const WHATSAPP_CHOICES = ['Message sent', 'They replied', 'Sent the brochure', 'Sent the application link'];
const none = <T,>(): Promise<T[]> => Promise.resolve([]);

export default function LeadPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { can } = useAuth();
  const [sheet, setSheet] = useState<SheetName>(null);
  const [proofCount, setProofCount] = useState(0);
  const pendingCall = useRef(false);
  const pendingWhatsapp = useRef(false);
  const [bannerVersion, setBannerVersion] = useState(0);

  const { data, error, loading, refreshing, reload, silentReload } = useLoad<Bundle>(async () => {
    const lead = await api<Lead>(`/api/leads/${id}/`);
    const [stages, reminders, activities, documents] = await Promise.all([
      api('/api/stages/', { query: { pipeline_id: lead.pipeline_id } }).then(asList<Stage>).catch(() => none<Stage>()),
      can('reminders.view') ? api('/api/reminders/', { query: { lead: id, no_pagination: 'true' } }).then(asList<Reminder>).catch(() => none<Reminder>()) : none<Reminder>(),
      can('activities.view') ? api('/api/activities/', { query: { lead: id, no_pagination: 'true' } }).then(asList<Activity>).catch(() => none<Activity>()) : none<Activity>(),
      can('documents.view') ? api('/api/documents/', { query: { lead: id, no_pagination: 'true' } }).then(asList<Doc>).catch(() => none<Doc>()) : none<Doc>(),
    ]);
    return { lead, stages: stages.sort((a, b) => a.order - b.order), reminders, activities, documents };
  }, String(id));

  const open = (name: SheetName) => {
    setProofCount(0);
    setSheet(name);
  };

  // After a call (or a WhatsApp chat) the rep comes back to the app: offer to log it
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (pendingCall.current) {
        pendingCall.current = false;
        open('call');
      } else if (pendingWhatsapp.current) {
        pendingWhatsapp.current = false;
        open('whatsapp');
      }
    });
    return () => sub.remove();
  }, []);

  const done = () => {
    setSheet(null);
    setBannerVersion((v) => v + 1);
    silentReload();
  };

  if (loading && !data) return <Loading />;
  if (!data) {
    return (
      <Screen>
        <ErrorBox text={error || 'This lead is not available to you any more.'} />
        <Btn title="Back" onPress={() => router.back()} />
      </Screen>
    );
  }
  const { lead, stages, reminders, activities, documents } = data;
  const canCall = dialable(lead.phone);
  const pendingReminders = reminders.filter((r) => ['pending', 'due', 'snoozed', 'rescheduled'].includes(r.status));
  const counts = {
    calls: activities.filter((a) => a.activity_type === 'call').length,
    answered: activities.filter((a) => a.call_status === 'connected').length,
    talk: activities.reduce((sum, a) => sum + (a.call_duration || 0), 0),
    whatsapp: activities.filter((a) => a.activity_type === 'whatsapp').length,
    notes: activities.filter((a) => a.activity_type === 'note').length,
  };
  const nextDue = duePill(lead.next_followup_at);
  const startCall = () => {
    pendingCall.current = true;
    rememberCall(lead.id, lead.name);
    callNumber(lead.phone!);
  };
  const startWhatsapp = () => {
    pendingWhatsapp.current = true;
    whatsappNumber(lead.phone!);
  };

  const claim = async () => {
    try {
      await api(`/api/leads/${lead.id}/claim/`, { method: 'POST' });
      silentReload();
    } catch (e) {
      Alert.alert('Could not claim', errorText((e as { data?: unknown }).data, (e as Error).message));
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: lead.name }} />
      <Screen onRefresh={reload} refreshing={refreshing}>
        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <T bold style={{ fontSize: 20 }}>{lead.name}</T>
              <T muted>{[lead.course_name, lead.campaign_name].filter(Boolean).join(' · ') || lead.pipeline_name}</T>
              {lead.place || lead.qualification ? <T muted small>{[lead.place, lead.qualification].filter(Boolean).join(' · ')}</T> : null}
            </View>
            {lead.stage_name ? <Pill text={lead.stage_name} tone="info" /> : null}
          </View>
          <T>{lead.phone || 'No phone number'}{lead.email ? `  ·  ${lead.email}` : ''}</T>
          {lead.contact_masked ? <T small muted>Contact details are hidden for your role, so calling is switched off.</T> : null}
          <T small muted>Last contact: {lead.last_contacted_at ? `${when(lead.last_contacted_at)}` : 'never'}  ·  Owner: {lead.assigned_to_name || 'nobody (queue)'}</T>
          {lead.pending_action_note ? <T small>Note for the student: {lead.pending_action_note}</T> : null}
          {lead.missing_required && lead.missing_required.length ? <T small color={colors.warn}>Some required details are missing. Fill them in on the web CRM.</T> : null}
        </Card>

        {can('activities.create') ? <PendingCallBanner leadId={lead.id} version={bannerVersion} onUpdate={() => open('call')} /> : null}

        <Card>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
            <Tile n={counts.calls} label="Calls" />
            <Tile n={counts.answered} label="Answered" />
            <Tile n={talkTime(counts.talk)} label="Talk time" />
          </View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
            <Tile n={counts.whatsapp} label="WhatsApp" />
            <Tile n={counts.notes} label="Notes" />
            <Tile n={pendingReminders.length} label="Follow-ups" />
          </View>
          {nextDue ? <Pill text={`Next: ${nextDue.text}`} tone={nextDue.tone} /> : null}
        </Card>

        {canCall ? (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Btn title="Call" onPress={startCall} />
            </View>
            <View style={{ flex: 1 }}>
              <Btn kind="ghost" title="WhatsApp" onPress={startWhatsapp} />
            </View>
            <View style={{ flex: 1 }}>
              <Btn kind="ghost" title="SMS" onPress={() => smsNumber(lead.phone!)} />
            </View>
          </View>
        ) : null}

        {lead.course ? (
          <Btn kind="ghost" title={`Course guide: ${lead.course_name}`} onPress={() => router.push({ pathname: '/guide/[id]', params: { id: String(lead.course), phone: canCall ? lead.phone! : '' } })} />
        ) : null}

        <Btn kind="ghost" title="Admission and fees" onPress={() => router.push({ pathname: '/admit/[id]', params: { id: String(lead.id), name: lead.name, phone: canCall ? lead.phone! : '' } })} />

        <Btn kind="ghost" title="Application form" onPress={() => router.push({ pathname: '/application/[id]', params: { id: String(lead.id), name: lead.name, phone: canCall ? lead.phone! : '' } })} />

        {!lead.assigned_to && (can('leads.edit') || can('leads.change_stage')) ? <Btn title="Claim this lead" onPress={claim} /> : null}

        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {can('activities.create') ? <Action title="Log a call" onPress={() => open('call')} /> : null}
          {can('activities.create') ? <Action title="Log WhatsApp" onPress={() => open('whatsapp')} /> : null}
          {can('reminders.manage') ? <Action title="Set follow-up" onPress={() => open('followup')} /> : null}
          {can('leads.change_stage') ? <Action title="Move stage" onPress={() => open('stage')} /> : null}
          {can('documents.upload') ? <Action title="Add proof" onPress={() => open('proof')} /> : null}
        </View>

        <H>Follow-ups</H>
        {pendingReminders.length ? (
          pendingReminders.map((r) => (
            <Card key={r.id}>
              <T bold color={new Date(r.scheduled_at) < new Date() ? colors.danger : colors.text}>{clock(r.scheduled_at)}  ({when(r.scheduled_at)})</T>
              {r.note ? <T muted small>{r.note}</T> : null}
            </Card>
          ))
        ) : (
          <Empty text="No follow-up is set for this lead." />
        )}

        <H>History</H>
        {activities.length ? (
          activities.slice(0, 20).map((a) => (
            <Card key={a.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <T small bold>{a.activity_type.replace('_', ' ')} · {a.user_name}</T>
                <T small muted>{clock(a.timestamp)}</T>
              </View>
              {callLine(a) ? <T small muted>{callLine(a)}</T> : null}
              <T>{a.note}</T>
            </Card>
          ))
        ) : (
          <Empty text="Nothing recorded yet." />
        )}

        {documents.length ? (
          <>
            <H>Proof and documents</H>
            {documents.slice(0, 15).map((d) => (
              <Card key={d.id}>
                <T bold small>{d.file_name}</T>
                <T muted small>{d.category.replace('_', ' ')} · {d.user_name} · {clock(d.uploaded_at)}</T>
              </Card>
            ))}
          </>
        ) : null}
      </Screen>

      <Sheet visible={sheet === 'call'} title="How did the call go?" onClose={() => setSheet(null)}>
        <CallForm leadId={lead.id} phone={lead.phone} onDone={done} />
      </Sheet>
      <Sheet visible={sheet === 'whatsapp'} title="What happened on WhatsApp?" onClose={() => setSheet(null)}>
        <WhatsappForm lead={lead} onDone={done} />
      </Sheet>
      <Sheet visible={sheet === 'followup'} title="Set a follow-up" onClose={() => setSheet(null)}>
        <FollowUpForm lead={lead} proofCount={proofCount} onProof={() => setProofCount((n) => n + 1)} onDone={done} />
      </Sheet>
      <Sheet visible={sheet === 'proof'} title="Add proof" onClose={() => setSheet(null)}>
        <ProofPicker leadId={lead.id} count={proofCount} onAdded={() => setProofCount((n) => n + 1)} />
        <Btn title="Done" onPress={done} />
      </Sheet>
      <Sheet visible={sheet === 'stage'} title="Move to another stage" onClose={() => setSheet(null)}>
        <StageForm lead={lead} stages={stages} proofCount={proofCount} onProof={() => setProofCount((n) => n + 1)} onDone={done} onLost={() => open('lost')} />
      </Sheet>
      <Sheet visible={sheet === 'lost'} title="Mark as lost" onClose={() => setSheet(null)}>
        <LostForm lead={lead} stages={stages} proofCount={proofCount} onProof={() => setProofCount((n) => n + 1)} />
      </Sheet>
    </>
  );
}

function Action({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ backgroundColor: '#dbeafe', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12 }}>
      <Text style={{ color: colors.primary, fontWeight: '700' }}>{title}</Text>
    </Pressable>
  );
}

function Tile({ n, label }: { n: number | string; label: string }) {
  return (
    <View style={{ alignItems: 'center' }}>
      <T bold style={{ fontSize: 22 }}>{n}</T>
      <T muted small>{label}</T>
    </View>
  );
}

type FormProps = { lead: Lead; proofCount: number; onProof: () => void };

function WhatsappForm({ lead, onDone }: { lead: Lead; onDone: () => void }) {
  const [what, setWhat] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    const text = [what, note.trim()].filter(Boolean).join(': ');
    if (!text) return setError('Choose what happened or write a note.');
    setBusy(true);
    setError('');
    try {
      await api('/api/activities/', { method: 'POST', body: { lead: lead.id, activity_type: 'whatsapp', note: text } });
      onDone();
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Chips items={WHATSAPP_CHOICES.map((o) => ({ label: o, value: o }))} value={what} onPick={setWhat} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} multiline placeholder="What did they say?" />
      <ErrorBox text={error} />
      <Btn title="Save" onPress={save} busy={busy} />
      <Btn kind="ghost" title="Nothing was sent" onPress={onDone} />
    </>
  );
}

function FollowUpForm({ lead, proofCount, onProof, onDone }: FormProps & { onDone: () => void }) {
  const choices = followUpChoices();
  const [pick, setPick] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (pick === null) return setError('Choose when to follow up.');
    setBusy(true);
    setError('');
    try {
      await api('/api/reminders/', { method: 'POST', body: { lead: lead.id, scheduled_at: choices[pick].date.toISOString(), note: note.trim() || undefined } });
      onDone();
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Chips items={choices.map((c, i) => ({ label: c.label, value: i }))} value={pick} onPick={setPick} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="What to talk about" />
      <ProofPicker leadId={lead.id} count={proofCount} onAdded={onProof} />
      <ErrorBox text={error} />
      <Btn title="Save follow-up" onPress={save} busy={busy} />
    </>
  );
}

function StageForm({ lead, stages, proofCount, onProof, onDone, onLost }: FormProps & { stages: Stage[]; onDone: () => void; onLost: () => void }) {
  const { can } = useAuth();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const current = stages.find((s) => s.id === lead.stage);
  const forward = stages.filter((s) => current && s.order > current.order && !EXIT_KINDS.includes(s.kind));
  const next = forward[0];
  const options = can('leads.skip_stage_rules') ? stages.filter((s) => s.id !== lead.stage && !EXIT_KINDS.includes(s.kind)) : next ? [next] : [];
  const others = stages.filter((s) => EXIT_KINDS.includes(s.kind) && s.kind !== 'lost' && s.id !== lead.stage);
  const hasLost = stages.some((s) => s.kind === 'lost');

  // Tapping a stage opens the note box; the move happens on confirm
  const [picked, setPicked] = useState<Stage | null>(null);
  const [note, setNote] = useState('');
  const pick = (stage: Stage) => {
    setPicked(stage);
    setNote('');
    setError('');
  };

  const move = async (stage: Stage) => {
    const text = note.trim();
    if (stage.reason_required && !text) return setError('Write the reason for this move.');
    setBusy(stage.id);
    setError('');
    try {
      const why = !text ? {} : EXIT_KINDS.includes(stage.kind) ? { lost_reason: text } : { stage_note: text };
      await api(`/api/leads/${lead.id}/`, { method: 'PATCH', body: { stage: stage.id, ...why } });
      if (stage.kind === 'handoff') {
        Alert.alert('Handed over', 'This lead now belongs to the Paperwork team.');
        router.back();
      } else onDone();
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <T muted>Now: <Text style={{ fontWeight: '700', color: colors.text }}>{current?.name || 'no stage'}</Text></T>
      <ProofPicker leadId={lead.id} count={proofCount} onAdded={onProof} />
      <ErrorBox text={error} />
      {picked ? (
        <>
          <Field label={picked.reason_required ? `Reason for moving to ${picked.name}` : `Note about moving to ${picked.name} (optional)`} value={note} onChangeText={setNote} multiline />
          <Btn title={`Move to ${picked.name}`} onPress={() => move(picked)} busy={busy === picked.id} />
          <Btn kind="ghost" title="Choose another stage" onPress={() => setPicked(null)} />
        </>
      ) : (
        <>
          {options.length ? options.map((s) => <Btn key={s.id} title={`Move to ${s.name}`} onPress={() => pick(s)} />) : <Empty text="This is the last stage. There is no next stage." />}
          {others.map((s) => <Btn key={s.id} kind="ghost" title={`Move to ${s.name}`} onPress={() => pick(s)} />)}
          {hasLost ? <Btn kind="danger" title="Mark as lost…" onPress={onLost} /> : null}
        </>
      )}
    </>
  );
}

function LostForm({ lead, stages, proofCount, onProof }: FormProps & { stages: Stage[] }) {
  const { data: reasons } = useLoad(() => api('/api/lost-reasons/').then((d) => asList<{ id: number; name: string; requires_note: boolean }>(d)));
  const [reason, setReason] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lostStage = stages.find((s) => s.kind === 'lost');

  const save = async () => {
    if (!lostStage) return setError('This pipeline has no Lost stage.');
    if (reason === null && lostStage.reason_required) return setError('Choose why the lead was lost.');
    const text = note.trim();
    if (!text && reasons?.find((r) => r.id === reason)?.requires_note) return setError('Write a note for this reason.');
    setBusy(true);
    setError('');
    try {
      await api(`/api/leads/${lead.id}/`, { method: 'PATCH', body: { stage: lostStage.id, lost_reason_ref: reason, lost_reason: text || undefined } });
      Alert.alert('Marked as lost', 'The lead moved to the Lost vault. An Admin can restore it.');
      router.back();
    } catch (e) {
      setError(errorText((e as { data?: unknown }).data, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <T bold>Why was it lost?</T>
      {reasons ? <Chips items={reasons.map((r) => ({ label: r.name, value: r.id }))} value={reason} onPick={setReason} /> : <Loading />}
      <Field label="Note" value={note} onChangeText={setNote} placeholder="What happened" multiline />
      <ProofPicker leadId={lead.id} count={proofCount} onAdded={onProof} />
      <ErrorBox text={error} />
      <Btn kind="danger" title="Mark as lost" onPress={save} busy={busy} />
    </>
  );
}
