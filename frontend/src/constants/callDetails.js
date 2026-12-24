// The details of a call logged on the phone app: "Outgoing · Answered · 3 min" (empty when none were saved).
const DIRECTIONS = { outgoing: 'Outgoing', incoming: 'Incoming' };
const STATUSES = { connected: 'Answered', no_answer: 'No answer', busy: 'Busy', missed: 'Missed' };

export function callLine(activity) {
  const seconds = activity?.call_duration || 0;
  const talked = !seconds ? '' : seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
  return [DIRECTIONS[activity?.call_direction], STATUSES[activity?.call_status], talked].filter(Boolean).join(' · ');
}
