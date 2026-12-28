import React, { useState } from 'react';
import Dialog from './Dialog';

// Views rendered by the imperative helpers in confirm.jsx
export const ConfirmView = ({ title, message, confirmText, cancelText, danger, onDone }) => {
  const [open, setOpen] = useState(true);
  const close = (value) => {
    setOpen(false);
    onDone(value);
  };
  return (
    <Dialog
      open={open}
      onClose={() => close(false)}
      title={title}
      maxWidth={440}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={() => close(false)} data-autofocus={danger ? '' : undefined}>{cancelText}</button>
          <button
            type="button"
            className={danger ? 'btn-danger' : 'btn-primary'}
            onClick={() => close(true)}
            data-autofocus={danger ? undefined : ''}
          >
            {confirmText}
          </button>
        </>
      )}
    >
      {message && <p className="ui-dialog-message">{message}</p>}
    </Dialog>
  );
};

export const PromptView = ({ title, message, label, placeholder, required, defaultValue, multiline, confirmText, cancelText, onDone }) => {
  const [open, setOpen] = useState(true);
  const [value, setValue] = useState(defaultValue || '');
  const [error, setError] = useState('');
  const inputId = React.useId();
  const errorId = `${inputId}-error`;

  const close = (result) => {
    setOpen(false);
    onDone(result);
  };
  const submit = (e) => {
    e?.preventDefault();
    if (required && !value.trim()) {
      setError('This field is required.');
      return;
    }
    close(value.trim());
  };

  const InputTag = multiline ? 'textarea' : 'input';

  return (
    <Dialog
      open={open}
      onClose={() => close(null)}
      title={title}
      maxWidth={480}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={() => close(null)}>{cancelText}</button>
          <button type="submit" form={`${inputId}-form`} className="btn-primary">{confirmText}</button>
        </>
      )}
    >
      <form id={`${inputId}-form`} onSubmit={submit} noValidate>
        {message && <p className="ui-dialog-message">{message}</p>}
        <label htmlFor={inputId} className="ui-label">
          {label || 'Value'}{required && <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}> *</span>}
        </label>
        <InputTag
          id={inputId}
          className="glass-input"
          value={value}
          placeholder={placeholder}
          required={required}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          rows={multiline ? 4 : undefined}
          style={multiline ? { resize: 'vertical', minHeight: '96px' } : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            if (error) setError('');
          }}
          onKeyDown={(e) => {
            if (multiline && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(e);
          }}
        />
        {error && <p id={errorId} role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

// Lost dialog: pick a reason from the standard list (Admin-managed), plus a note when required
export const LostReasonView = ({ title, message, reasons, required = true, confirmText, cancelText, onDone }) => {
  const [open, setOpen] = useState(true);
  const [reasonId, setReasonId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const formId = React.useId();
  const chosen = reasons.find((r) => String(r.id) === String(reasonId));

  const close = (result) => {
    setOpen(false);
    onDone(result);
  };
  const submit = (e) => {
    e?.preventDefault();
    if (!chosen && required) return setError('Choose a reason from the list.');
    if (!chosen) return close({ lost_reason: note.trim() });
    if (chosen.requires_note && !note.trim()) return setError(`Please write a note for "${chosen.name}".`);
    close({ lost_reason_ref: chosen.id, lost_reason: note.trim() });
  };

  return (
    <Dialog
      open={open}
      onClose={() => close(null)}
      title={title}
      maxWidth={480}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={() => close(null)}>{cancelText}</button>
          <button type="submit" form={`${formId}-form`} className="btn-primary">{confirmText}</button>
        </>
      )}
    >
      <form id={`${formId}-form`} onSubmit={submit} noValidate>
        {message && <p className="ui-dialog-message">{message}</p>}
        <label htmlFor={`${formId}-reason`} className="ui-label">Reason{required ? <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}> *</span> : ' (optional)'}</label>
        <select
          id={`${formId}-reason`}
          className="glass-input"
          value={reasonId}
          aria-invalid={error ? true : undefined}
          onChange={(e) => { setReasonId(e.target.value); setError(''); }}
          data-autofocus=""
        >
          <option value="">Choose a reason…</option>
          {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <label htmlFor={`${formId}-note`} className="ui-label" style={{ marginTop: 12 }}>
          Note{chosen?.requires_note && <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}> *</span>}
        </label>
        <textarea
          id={`${formId}-note`}
          className="glass-input"
          rows={3}
          style={{ resize: 'vertical' }}
          value={note}
          placeholder="Optional details"
          onChange={(e) => { setNote(e.target.value); setError(''); }}
        />
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};
