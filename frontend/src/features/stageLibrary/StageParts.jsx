import React from 'react';
import { STAGE_KINDS, TEAMS, kindInfo, labelStyle, teamInfo } from './stageOptions';
import { EXIT_KINDS } from '../../constants/stageKinds';

/** A small coloured badge with the stage type ("Open", "Lost" ...) */
export const KindBadge = ({ kind }) => {
  const info = kindInfo(kind);
  return (
    <span title={info.help} style={{ fontSize: '11px', color: info.color, background: info.bg, padding: '2px 8px', borderRadius: '10px', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
      {info.label}
    </span>
  );
};

/** "Stage type" select with a one-line explanation of the chosen type */
export const StageKindField = ({ id, value, onChange }) => (
  <div>
    <label htmlFor={id} style={labelStyle}>Stage type</label>
    <select id={id} className="glass-input" value={value || 'open'} onChange={(e) => onChange(e.target.value)} aria-describedby={`${id}-help`}>
      {STAGE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
    </select>
    <p id={`${id}-help`} style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 }}>
      {kindInfo(value).help}
    </p>
  </div>
);

/** "Team" select: which team works leads in this stage */
export const StageTeamField = ({ id, value, onChange }) => (
  <div>
    <label htmlFor={id} style={labelStyle}>Team</label>
    <select id={id} className="glass-input" value={value || 'none'} onChange={(e) => onChange(e.target.value)}>
      {TEAMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
    </select>
    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 }}>
      {teamInfo(value).help}
    </p>
  </div>
);

/** "Reason required" tick. Until someone ticks or unticks it, exit types require a reason and the others do not. */
export const StageReasonField = ({ id, form, onChange }) => (
  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
    <input type="checkbox" id={id} checked={form.reason_required ?? EXIT_KINDS.includes(form.kind)}
      onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18 }} />
    <label htmlFor={id} style={{ fontSize: 14 }}>Reason required when a lead is moved into this stage</label>
  </div>
);
