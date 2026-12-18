import React from 'react';

const labelStyle = { display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' };
const INPUT_TYPES = { number: 'number', currency: 'number', date: 'date', email: 'email', phone: 'tel' };
const RED = 'var(--danger-text, #dc2626)';

/**
 * One custom field of a lead, drawn by its type (text, long text, number, amount, date, dropdown, tick box, e-mail, phone).
 * `field` is one entry of GET /pipelines/{id}/fields/. Values are always strings ('true' / 'false' for a tick box).
 * The browser's own "required" check is NOT used on purpose: the server enforces the rules and its message is shown
 * under the field (`error`), the same message every other way of adding a lead would give.
 */
const CustomFieldInput = ({ field, value, onChange, error, idPrefix = 'lead-cf', disabled = false }) => {
  const id = `${idPrefix}-${field.id}`;
  const text = value ?? '';
  // "Required" always applies; a field needed only from a certain stage is explained in words instead of a red star
  const mustHave = Boolean(field.required) && !field.required_from_stage;
  const describedBy = [field.help_text && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const common = {
    id,
    disabled,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
    'aria-required': mustHave || undefined,
  };
  const invalidStyle = error ? { borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.05)' } : undefined;
  const options = Array.isArray(field.options) ? field.options : [];

  const label = (
    <>
      {field.label}
      {mustHave && <span aria-hidden="true" style={{ color: RED }}> *</span>}
      {mustHave && <span className="sr-only"> (required)</span>}
    </>
  );

  let control;
  if (field.field_type === 'dropdown') {
    control = (
      <select {...common} className="glass-input" style={invalidStyle} value={text} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select...</option>
        {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
        {text && !options.includes(text) && <option value={text}>{text}</option>}
      </select>
    );
  } else if (field.field_type === 'textarea') {
    control = (
      <textarea {...common} className="glass-input" style={{ minHeight: '72px', resize: 'vertical', ...invalidStyle }} value={text} onChange={(e) => onChange(e.target.value)} />
    );
  } else if (field.field_type === 'checkbox') {
    control = (
      <label htmlFor={id} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '600', cursor: disabled ? 'default' : 'pointer' }}>
        <input
          {...common}
          type="checkbox"
          checked={String(text).toLowerCase() === 'true'}
          onChange={(e) => onChange(e.target.checked ? 'true' : 'false')}
          style={{ width: '18px', height: '18px', accentColor: 'var(--brand-blue)' }}
        />
        {label}
      </label>
    );
  } else {
    control = (
      <input
        {...common}
        type={INPUT_TYPES[field.field_type] || 'text'}
        step={field.field_type === 'currency' ? '0.01' : undefined}
        inputMode={field.field_type === 'number' || field.field_type === 'currency' ? 'decimal' : undefined}
        className="glass-input"
        style={invalidStyle}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <div>
      {field.field_type !== 'checkbox' && <label htmlFor={id} style={labelStyle}>{label}</label>}
      {control}
      {field.required_from_stage_name && (
        <p style={{ fontSize: '12px', color: 'var(--warning-text, #92400e)', marginTop: '4px' }}>
          Must be filled in before the lead reaches &ldquo;{field.required_from_stage_name}&rdquo;.
        </p>
      )}
      {field.help_text && <p id={`${id}-help`} style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>{field.help_text}</p>}
      {error && <p id={`${id}-error`} role="alert" style={{ color: RED, fontSize: '12px', marginTop: '4px', fontWeight: '500' }}>{error}</p>}
    </div>
  );
};

export default CustomFieldInput;
