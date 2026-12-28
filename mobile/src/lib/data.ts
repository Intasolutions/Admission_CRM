import { Alert, Linking } from 'react-native';

export type Lead = {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  stage: number | null;
  stage_name: string | null;
  stage_kind: string | null;
  pipeline_id: number;
  pipeline_name: string;
  campaign_name: string | null;
  course_name: string | null;
  course: number | null;
  assigned_to: number | null;
  assigned_to_name: string | null;
  last_contacted_at: string | null;
  created_at: string;
  place: string | null;
  qualification: string | null;
  pending_action_note: string;
  contact_masked: boolean;
  is_at_risk: boolean;
  has_pending_reminder: boolean;
  next_followup_at: string | null;
  missing_required?: unknown[];
};

export type Stage = { id: number; name: string; order: number; kind: string; pipeline_id: number; probability: number; reason_required: boolean };
export type Reminder = { id: number; lead: number; scheduled_at: string; status: string; note: string | null };

export const EXIT_KINDS = ['lost', 'next_intake', 'domestic'];

/** Django lists come back plain or wrapped in {results}. */
export function asList<T = any>(data: any): T[] {
  return Array.isArray(data) ? data : data?.results ?? [];
}

/** A masked number (••••1234) cannot be dialled. */
export function dialable(phone?: string | null): boolean {
  return !!phone && !phone.includes('•');
}

function digits(phone: string) {
  return phone.replace(/[^\d+]/g, '');
}

export async function openLink(url: string, failure: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('Cannot open', failure);
  }
}

export const callNumber = (phone: string) => openLink(`tel:${digits(phone)}`, 'This phone cannot place calls.');
export const smsNumber = (phone: string) => openLink(`sms:${digits(phone)}`, 'This phone cannot send text messages.');
export const whatsappNumber = (phone: string, text?: string) => {
  // wa.me wants the country code without "+". A 10-digit Indian number gets 91.
  let d = digits(phone).replace('+', '');
  if (d.length === 10) d = `91${d}`;
  return openLink(`https://wa.me/${d}${text ? `?text=${encodeURIComponent(text)}` : ''}`, 'WhatsApp is not installed on this phone.');
};

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg' };

/** The server decides by file extension, so make sure the name ends with a proper one. */
export function nameWithExt(name: string | null | undefined, mime: string, fallbackBase: string): string {
  const base = name && name.trim() ? name.trim() : fallbackBase;
  if (/\.[a-z0-9]{2,4}$/i.test(base)) return base;
  return `${base}.${EXT[mime] || 'jpg'}`;
}

export function money(v?: string | number | null) {
  const n = Number(v || 0);
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/** The follow-up pill on a lead row: overdue (red), later today (amber), later (grey). null when nothing is due. */
export function duePill(iso?: string | null): { text: string; tone: 'danger' | 'warn' | 'neutral' } | null {
  if (!iso) return null;
  const d = new Date(iso);
  const now = new Date();
  if (d.getTime() < now.getTime()) return { text: `Overdue ${agoWords(now.getTime() - d.getTime())}`, tone: 'danger' };
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return { text: `Due today ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`, tone: 'warn' };
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (d.toDateString() === tomorrow.toDateString()) return { text: 'Due tomorrow', tone: 'neutral' };
  return { text: `Follow-up ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`, tone: 'neutral' };
}

function agoWords(ms: number): string {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h`;
  return `${Math.round(mins / 1440)} d`;
}

/** Follow-up time choices (no date-picker library: plain choices people actually use). */
export function followUpChoices(): { label: string; date: Date }[] {
  const at = (days: number, hour: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d;
  };
  const hour = new Date(Date.now() + 60 * 60 * 1000);
  const evening = at(0, 18);
  return [
    { label: 'In 1 hour', date: hour },
    ...(evening.getTime() > Date.now() + 30 * 60 * 1000 ? [{ label: 'This evening 6 pm', date: evening }] : []),
    { label: 'Tomorrow 10 am', date: at(1, 10) },
    { label: 'In 3 days', date: at(3, 10) },
    { label: 'Next week', date: at(7, 10) },
  ];
}

/** How a call went. The server works out "answered" from this. */
export const CALL_OUTCOMES = [
  { value: 'interested', label: 'Spoke: interested', answered: true },
  { value: 'needs_time', label: 'Spoke: needs time', answered: true },
  { value: 'not_interested', label: 'Not interested', answered: true },
  { value: 'no_answer', label: 'No answer', answered: false },
  { value: 'busy', label: 'Busy: call later', answered: false },
  { value: 'wrong_number', label: 'Wrong number', answered: false },
];

export type CallDetails = { call_direction: string; call_status: string; call_duration: number | null };

export function talkTime(seconds?: number | null): string {
  const s = seconds || 0;
  if (!s) return '0 min';
  if (s < 60) return `${s} s`;
  const mins = Math.round(s / 60);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

const STATUS_WORDS: Record<string, string> = { connected: 'Answered', no_answer: 'No answer', busy: 'Busy', missed: 'Missed' };

/** "Outgoing · Answered · 3 min", or '' for a call logged without details. */
export function callLine(c: CallDetails): string {
  const direction = c.call_direction === 'incoming' ? 'Incoming' : c.call_direction === 'outgoing' ? 'Outgoing' : '';
  return [direction, STATUS_WORDS[c.call_status], c.call_duration ? talkTime(c.call_duration) : ''].filter(Boolean).join(' · ');
}
