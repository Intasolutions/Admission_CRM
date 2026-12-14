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
 * Right-hand side panel (full-screen below 640px). Modal: traps focus, Esc closes,
 * restores focus to the opener on close.
 */
const Drawer = ({ open, onClose, title, subtitle, children, footer, width = 640 }) => {
  const panelRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    const previouslyFocused = document.activeElement;
    const panel = panelRef.current;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusFirst = () => {
      if (!panel) return;
      const preferred = panel.querySelector('[data-autofocus]');
      const first = preferred || panel.querySelector(FOCUSABLE);
      (first || panel).focus();
    };
    const raf = requestAnimationFrame(focusFirst);

    const onKey = (e) => {
      if (e.key === 'Escape') {
        // Let an open dialog (rendered above) handle its own Esc first
        if (document.querySelector('.ui-dialog-overlay')) return;
        e.stopPropagation();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      if (document.querySelector('.ui-dialog-overlay')) return;
      const items = [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="rbac-drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div
        ref={panelRef}
        className="rbac-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        style={{ '--rbac-drawer-width': `${width}px` }}
      >
        <header className="rbac-drawer-head">
          <div style={{ minWidth: 0 }}>
            <h2 id={titleId} className="rbac-drawer-title">{title}</h2>
            {subtitle && <div className="rbac-drawer-sub">{subtitle}</div>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel">
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="rbac-drawer-body">{children}</div>
        {footer && <footer className="rbac-drawer-foot">{footer}</footer>}
      </div>
    </div>,
    document.body
  );
};

export default Drawer;
