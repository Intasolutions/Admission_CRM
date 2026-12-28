import React from 'react';
import { createRoot } from 'react-dom/client';
import { ConfirmView, PromptView, LostReasonView } from './ConfirmViews';

/**
 * Mounts a component into a fresh root, and unmounts it once it resolves.
 */
function mountDialog(render) {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
      // Let the Dialog cleanup (focus restore) run before tearing down
      setTimeout(() => {
        root.unmount();
        host.remove();
      }, 0);
    };
    root.render(render(finish));
  });
}

/**
 * confirmDialog({ title, message, confirmText, cancelText, danger }) => Promise<boolean>
 */
export function confirmDialog({
  title = 'Are you sure?',
  message = '',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  danger = false,
} = {}) {
  return mountDialog((finish) => (
    <ConfirmView
      title={title}
      message={message}
      confirmText={confirmText}
      cancelText={cancelText}
      danger={danger}
      onDone={finish}
    />
  ));
}

/**
 * promptDialog({ title, message, label, placeholder, required, defaultValue, multiline }) => Promise<string|null>
 * Resolves with the trimmed value, or null when cancelled.
 */
export function promptDialog({
  title = 'Enter a value',
  message = '',
  label = '',
  placeholder = '',
  required = false,
  defaultValue = '',
  multiline = false,
  confirmText = 'Save',
  cancelText = 'Cancel',
} = {}) {
  return mountDialog((finish) => (
    <PromptView
      title={title}
      message={message}
      label={label}
      placeholder={placeholder}
      required={required}
      defaultValue={defaultValue}
      multiline={multiline}
      confirmText={confirmText}
      cancelText={cancelText}
      onDone={finish}
    />
  ));
}

/**
 * lostReasonDialog({ title, message, reasons }) => Promise<{ lost_reason_ref, lost_reason }|null>
 * Pick a reason from the standard Lost list (and a note when that reason needs one).
 */
export function lostReasonDialog({
  title = 'Mark as Lost',
  message = '',
  reasons = [],
  required = true,
  confirmText = 'Mark as Lost',
  cancelText = 'Cancel',
} = {}) {
  return mountDialog((finish) => (
    <LostReasonView
      title={title}
      message={message}
      reasons={reasons}
      required={required}
      confirmText={confirmText}
      cancelText={cancelText}
      onDone={finish}
    />
  ));
}
