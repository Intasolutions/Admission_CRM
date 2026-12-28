// The choices of a stage (shared by the Stage library screen and the stages of a pipeline).
// All stage rules come from the TYPE, never from the stage name. The old API field `pipeline` is the TEAM that works a stage.

export const STAGE_KINDS = [
  { value: 'open', label: 'Open', help: 'Normal working stage. Reps move leads through open stages in order.', color: '#475569', bg: '#f1f5f9' },
  { value: 'won', label: 'Won / Enrolled', help: 'The lead enrolled. Counts as a conversion in reports.', color: '#166534', bg: '#dcfce7' },
  { value: 'lost', label: 'Lost', help: 'Exit type: a reason is required (unless switched off) and follow-ups are blocked for reps. Hidden from users without the “See & revive Lost / Next-intake / Domestic leads” permission.', color: '#991b1b', bg: '#fee2e2' },
  { value: 'next_intake', label: 'Next intake', help: 'Exit type: a reason is required (unless switched off) and follow-ups are blocked for reps. Hidden from users without the “See & revive Lost / Next-intake / Domestic leads” permission.', color: '#92400e', bg: '#fef3c7' },
  { value: 'handoff', label: 'Handoff to Paperwork', help: 'The moment a lead enters this stage, Sales hands it to Paperwork: the Sales owner is released and Sales loses access. Set the team to Paperwork.', color: '#115e59', bg: '#ccfbf1' },
  { value: 'closed', label: 'Class started (closed)', help: 'The admission is complete. The lead is locked: only an Admin can still change it.', color: '#3730a3', bg: '#e0e7ff' },
  { value: 'domestic', label: 'Domestic', help: 'Exit type: a reason is required (unless switched off) and follow-ups are blocked for reps. Stays visible to everyone who can see the lead.', color: '#1e40af', bg: '#dbeafe' },
];
export const kindInfo = (kind) => STAGE_KINDS.find((k) => k.value === kind) || STAGE_KINDS[0];

export const TEAMS = [
  { value: 'none', label: 'Anyone (not tied to a team)', short: 'Anyone', help: 'Every role whose lead access covers the lead can see it.' },
  { value: 'sales', label: 'Sales team', short: 'Sales team', help: 'Worked by the Sales team. Hidden from Paperwork-only roles.' },
  { value: 'paperwork', label: 'Paperwork team', short: 'Paperwork team', help: 'Worked by the Paperwork team. Hidden from Sales-only roles.' },
];
export const teamInfo = (team) => TEAMS.find((t) => t.value === (team || 'none')) || TEAMS[0];

// The seven steps a student sees (Phase 6). Must match STUDENT_STEPS in backend/leads/portal.py.
export const STUDENT_STEP_NAMES = ['Counseling', 'Course & College', 'Documents', 'Application', 'Offer Letter', 'Fee / Seat Confirmed', 'Classes Started'];

export const DEFAULT_STAGE = { name: '', color: '#2563eb', is_final: false, probability: 50, kind: 'open', pipeline: 'none', reason_required: null };

export const labelStyle = {
  display: 'block', fontSize: 'var(--font-xs)', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '6px',
  textTransform: 'uppercase', letterSpacing: '0.04em',
};

// Keep probability a whole number between 0 and 100
export const normaliseProbability = (value) => {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return 0;
  return Math.min(100, Math.max(0, n));
};

/** The fields an "Update pipelines" can change, in plain words */
export const FIELD_LABELS = {
  color: 'Colour', partner_label: 'Words partners see', student_label: 'Words students see', student_step: 'Student tracker step', name: 'Name', reason_required: 'Reason required',
};

/** "used in 3 pipelines" */
export const usedInLabel = (n) => (n > 0 ? `used in ${n} ${n === 1 ? 'pipeline' : 'pipelines'}` : 'not used in any pipeline');
