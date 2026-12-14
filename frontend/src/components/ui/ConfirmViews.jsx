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
