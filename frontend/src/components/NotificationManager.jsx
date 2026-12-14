import React, { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import toast from 'react-hot-toast';
import { Bell, X } from 'lucide-react';
import api from '../api/client';
import { useNavigate } from 'react-router-dom';

const POLL_INTERVAL_MS = 60 * 1000;
const DUE_WINDOW_MS = 60 * 60 * 1000;

const REMINDERS_ENDPOINT = 'reminders/?pending_only=true&no_pagination=true';

// Stage kinds whose leads are "closed" (spec §7). Reminders on them only pop up for users
// who may work closed leads (leads.view_closed); the API already hides them from others.
const CLOSED_KINDS = ['lost', 'next_intake'];

const isActionableReminder = (rem, canViewClosed) => {
  if (rem.status !== 'pending') return false;
  // `lead_stage_kind` comes with the reminder payload; when absent the lead is treated as open.
  const kind = rem.lead_stage_kind;
  return canViewClosed || !CLOSED_KINDS.includes(kind);
};

/**
 * Polls the user's pending reminders once a minute (paused while the tab is
 * hidden), shows a toast for each one that has just come due, and hands the
 * list to `onReminders` so the header bell can use it without a second request.
 * Changing `refreshKey` forces an immediate re-check (e.g. when the bell opens).
 */
const NotificationManager = ({ onReminders, refreshKey = 0 }) => {
  const { user, can } = useAuth();
  const canViewReminders = can('reminders.view');
  const canViewClosed = can('leads.view_closed');
  const navigate = useNavigate();
  const notifiedSet = useRef(new Set());
  const onRemindersRef = useRef(onReminders);
  const checkRef = useRef(null);

  useEffect(() => {
    onRemindersRef.current = onReminders;
  }, [onReminders]);

  useEffect(() => {
    if (!user || !canViewReminders) {
      onRemindersRef.current?.([]);
      return undefined;
    }

    let cancelled = false;
    let inFlight = false;

    const showToast = (rem) => {
      toast.custom((t) => (
        <div
          role="alert"
          className="glass-card interactive animate-fade-in"
          style={{
            padding: '16px',
            display: 'flex',
            gap: '12px',
            alignItems: 'flex-start',
            cursor: 'pointer',
            boxShadow: '0 10px 40px rgba(0,0,0,0.1)',
            borderLeft: '4px solid #1e3a8a',
            maxWidth: '400px',
            position: 'relative',
          }}
          onClick={() => {
            toast.dismiss(t.id);
            navigate(`/leads/${rem.lead}`);
          }}
        >
          <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'rgba(30, 58, 138, 0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#1e3a8a', flexShrink: 0 }}>
            <Bell size={16} aria-hidden="true" />
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h4 style={{ fontWeight: '700', fontSize: '14px', margin: 0 }}>Reminder due{rem.lead_name ? `: ${rem.lead_name}` : ''}</h4>
              <button
                type="button"
                aria-label="Dismiss reminder"
                onClick={(e) => { e.stopPropagation(); toast.dismiss(t.id); }}
                style={{ background: 'none', padding: '4px', color: '#475569' }}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <p style={{ fontSize: '13px', color: '#475569', margin: 0 }}>{rem.note || 'You have a scheduled task.'}</p>
            <p style={{ fontSize: '11px', color: '#1e3a8a', marginTop: '8px', fontWeight: 'bold' }}>Click to view details</p>
          </div>
        </div>
      ), { duration: 15000, position: 'top-right' });
    };

    const checkReminders = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const res = await api.get(REMINDERS_ENDPOINT);
        if (cancelled) return;
        const all = Array.isArray(res.data) ? res.data : (res.data.results || []);
        const reminders = all.filter((rem) => isActionableReminder(rem, canViewClosed));
        onRemindersRef.current?.(reminders);

        const now = Date.now();
        reminders.forEach((rem) => {
          const timeDiff = now - new Date(rem.scheduled_at).getTime();
          // Pop if due within the last hour and not yet shown this session.
          if (timeDiff >= -10000 && timeDiff <= DUE_WINDOW_MS && !notifiedSet.current.has(rem.id)) {
            notifiedSet.current.add(rem.id);
            showToast(rem);
          }
        });
      } catch (err) {
        console.error('Failed to check reminders', err);
      } finally {
        inFlight = false;
      }
    };

    const handleVisibility = () => {
      if (!document.hidden) checkReminders();
    };

    checkRef.current = checkReminders;
    checkReminders();
    const interval = setInterval(checkReminders, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      checkRef.current = null;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [user, navigate, canViewReminders, canViewClosed]);

  useEffect(() => {
    if (refreshKey) checkRef.current?.();
  }, [refreshKey]);

  return null;
};

export default NotificationManager;
