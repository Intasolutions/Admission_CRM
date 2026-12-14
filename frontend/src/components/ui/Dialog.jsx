import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Accessible modal dialog.
 * - Portals to document.body
 * - role="dialog", aria-modal, aria-labelledby
 * - Focuses the first focusable element on open, traps Tab, Esc closes,
 *   restores focus to the previously focused element on close.
 */
const Dialog = ({
  open,
  onClose,
  title,
  children,
  footer,
  maxWidth = 480,
  closeOnBackdrop = true,
  initialFocusRef,
}) => {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  // Keep the latest onClose without re-running the focus/keyboard effect
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const panel = panelRef.current;

    const focusFirst = () => {
      if (!panel) return;
      if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
        return;
      }
      // Prefer an explicit [data-autofocus], then the first focusable in the body,
      // then the footer, and only then the header close button.
      const explicit = panel.querySelector('[data-autofocus]');
      const body = panel.querySelector('[data-dialog-body]');
      const footer = panel.querySelector('.ui-dialog-footer');
      const target = explicit
        || (body && body.querySelector(FOCUSABLE))
        || (footer && footer.querySelector(FOCUSABLE))
        || panel.querySelector(FOCUSABLE)
        || panel;
      target.focus();
    };
    const raf = requestAnimationFrame(focusFirst);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = Array.from(panel.querySelectorAll(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function' && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [open, initialFocusRef]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="ui-dialog-overlay"
      onMouseDown={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panelRef}
        className="ui-dialog-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        style={{ maxWidth: typeof maxWidth === 'number' ? `${maxWidth}px` : maxWidth }}
      >
        <div className="ui-dialog-header">
          {title ? (
            <h2 id={titleId} className="ui-dialog-title">{title}</h2>
          ) : <span />}
          <button type="button" className="ui-dialog-close" aria-label="Close dialog" onClick={() => onClose?.()}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="ui-dialog-body" data-dialog-body>
          {children}
        </div>
        {footer && <div className="ui-dialog-footer">{footer}</div>}
      </div>
    </div>,
    document.body
  );
};

export default Dialog;
