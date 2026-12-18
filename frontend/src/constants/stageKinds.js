// Stage kinds (spec §7): open | won | lost | next_intake | domestic | closed. Rules are never inferred from
// stage names. The backend holds the same lists in `leads/rbac.py`; keep both in step.

// Exit kinds need a reason and block follow-ups for users without leads.view_closed.
export const EXIT_KINDS = ['lost', 'next_intake', 'domestic'];

// Closed kinds are hidden from users without leads.view_closed.
export const CLOSED_KINDS = ['lost', 'next_intake'];

// Plain words for each kind (shown next to a stage when a pipeline is made from chosen stages)
export const KIND_LABELS = {
  open: 'Open', won: 'Won / Enrolled', lost: 'Lost', next_intake: 'Next intake', handoff: 'Handoff to Paperwork',
  closed: 'Class started', domestic: 'Domestic',
};
