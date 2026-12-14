import React, { useId } from 'react';
import { AlertTriangle, Check, Lock, Minus, ShieldCheck } from 'lucide-react';

/** Accessible on/off switch (button role="switch"). */
export const Switch = ({ checked, onChange, disabled = false, label, describedBy, size = 'md', className = '' }) => (
  <button
    type="button"
    role="switch"
    aria-checked={!!checked}
    aria-label={label}
    aria-describedby={describedBy}
    disabled={disabled}
    onClick={() => onChange?.(!checked)}
    className={`rbac-switch rbac-switch--${size} ${checked ? 'is-on' : ''} ${className}`.trim()}
  >
    <span className="rbac-switch-thumb" aria-hidden="true" />
  </button>
);

/** Tri-state checkbox for module-level select all / none. state: 'all' | 'some' | 'none' */
export const TriCheckbox = ({ state, onChange, label, disabled = false }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false'}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange?.(state !== 'all')}
    className={`rbac-tri ${state !== 'none' ? 'is-on' : ''}`}
  >
    {state === 'all' && <Check size={14} strokeWidth={3} aria-hidden="true" />}
    {state === 'some' && <Minus size={14} strokeWidth={3} aria-hidden="true" />}
  </button>
);

export const ColorDot = ({ color, size = 10 }) => (
  <span
    aria-hidden="true"
    className="rbac-dot"
    style={{ width: size, height: size, background: color || 'var(--text-tertiary)' }}
  />
);

export const RoleTag = ({ name, color, locked = false }) => (
  <span className="rbac-role-tag">
    <ColorDot color={color} />
    <span>{name || 'No role'}</span>
    {locked && <Lock size={12} aria-label="Locked" />}
  </span>
);

export const DangerBadge = ({ compact = false }) => (
  <span className="rbac-badge rbac-badge--danger" title="Sensitive permission">
    <AlertTriangle size={12} aria-hidden="true" />
    {compact ? <span className="sr-only">Sensitive</span> : 'Sensitive'}
  </span>
);

export const SystemBadge = () => (
  <span className="rbac-badge rbac-badge--neutral" title="Built-in role: can be edited but not deleted">
    <ShieldCheck size={12} aria-hidden="true" /> Built-in
  </span>
);

export const LockedBadge = () => (
  <span className="rbac-badge rbac-badge--locked" title="The Administrator role can always do everything">
    <Lock size={12} aria-hidden="true" /> Can't be changed
  </span>
);

/** Status banner. tone: info | warning | danger */
export const Banner = ({ tone = 'info', icon: Icon, title, children, role }) => (
  <div className={`rbac-banner rbac-banner--${tone}`} role={role}>
    {Icon && <Icon size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 1 }} />}
    <div style={{ minWidth: 0 }}>
      {title && <strong style={{ display: 'block', marginBottom: children ? 2 : 0 }}>{title}</strong>}
      {children}
    </div>
  </div>
);

/** Radio-card picker for the lead data scope, with plain-language descriptions. */
export const ScopePicker = ({ value, onChange, scopes, disabled = false, legend = 'Which leads can they see?' }) => {
  const name = useId();
  return (
    <fieldset className="rbac-scope" disabled={disabled}>
      <legend className="ui-label">{legend}</legend>
      <div className="rbac-scope-grid">
        {scopes.map((s) => (
          <label key={s.key} className={`rbac-scope-option ${value === s.key ? 'is-selected' : ''}`}>
            <input
              type="radio"
              name={name}
              value={s.key}
              checked={value === s.key}
              onChange={() => onChange?.(s.key)}
            />
            <span>
              <span className="rbac-scope-label">{s.label}</span>
              <span className="rbac-scope-desc">{s.description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
};

/** Permission chip (shows the plain-language label), used in diffs and audit entries. */
export const PermChip = ({ label, tone = 'neutral', danger = false }) => (
  <span className={`rbac-chip rbac-chip--${tone} ${danger ? 'is-danger' : ''}`}>
    {tone === 'added' && <span aria-hidden="true">+</span>}
    {tone === 'removed' && <span aria-hidden="true">−</span>}
    <span className="sr-only">{tone === 'added' ? 'Added: ' : tone === 'removed' ? 'Removed: ' : ''}</span>
    {label}
    {danger && <AlertTriangle size={11} aria-label="sensitive" />}
  </span>
);
