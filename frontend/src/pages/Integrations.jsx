import React from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import {
  ArrowLeft, Mail, MessageSquare, Smartphone,
  Zap, Check, Globe, Clock,
  ShieldCheck, ArrowRight, Settings as SettingsIcon,
  Loader2, Facebook, Slack, Calendar, CreditCard,
  FileSpreadsheet
} from 'lucide-react';
import api from '../api/client';
import GoogleSheetsModal from '../components/GoogleSheetsModal';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';

const IntegrationCard = ({ icon: Icon, title, description, connected, color, delay, comingSoon, onConnect, onDisconnect, onConfigure, loading }) => (
  <motion.div
    initial={{ opacity: 0, y: 20 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ delay }}
    whileHover={comingSoon ? undefined : { y: -5, boxShadow: '0 12px 24px -10px rgba(0,0,0,0.1)' }}
    className="glass-card"
    aria-disabled={comingSoon || undefined}
    style={{
      display: 'flex',
      flexDirection: 'column',
      gap: '24px',
      padding: '32px',
      position: 'relative',
      overflow: 'hidden',
      transition: 'all 0.3s ease',
      height: '100%',
      opacity: comingSoon ? 0.72 : 1
    }}
  >
    {(connected || comingSoon) && (
      <div style={{
        position: 'absolute',
        top: '20px',
        right: '20px',
        background: comingSoon ? 'var(--bg-tertiary, #f1f5f9)' : 'rgba(16, 185, 129, 0.1)',
        color: comingSoon ? 'var(--text-secondary)' : 'var(--success-text, #047857)',
        padding: '6px 12px',
        borderRadius: '20px',
        fontSize: '12px',
        fontWeight: '700',
        display: 'flex',
        alignItems: 'center',
        gap: '6px'
      }}>
        {comingSoon ? <><Clock size={14} aria-hidden="true" /> Coming soon</> : <><Check size={14} aria-hidden="true" /> Connected</>}
      </div>
    )}

    <div style={{
      width: '64px',
      height: '64px',
      borderRadius: '16px',
      background: `linear-gradient(135deg, ${color}15, ${color}30)`,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: color
    }}>
      <Icon size={32} aria-hidden="true" />
    </div>

    <div style={{ flex: 1 }}>
      <h3 style={{ fontSize: '20px', fontWeight: '700', marginBottom: '8px', color: 'var(--text-primary)' }}>{title}</h3>
      <p style={{ fontSize: '15px', color: 'var(--text-secondary)', lineHeight: '1.6' }}>{description}</p>
      {comingSoon && connected && (
        <p style={{ fontSize: '12px', color: 'var(--warning-text, #b45309)', marginTop: '8px' }}>
          Settings were saved earlier but are not used by the CRM yet.
        </p>
      )}
    </div>

    <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
      {comingSoon ? (
        connected ? (
          <button
            type="button"
            onClick={onDisconnect}
            disabled={loading}
            className="btn-secondary"
            style={{ flex: 1, padding: '10px', fontSize: '14px', border: '1px solid #ef4444', color: 'var(--danger-text, #dc2626)' }}
          >
            {loading ? 'Removing…' : 'Remove saved settings'}
          </button>
        ) : (
          <button type="button" className="btn-secondary" disabled aria-disabled="true" style={{ flex: 1, cursor: 'not-allowed' }}>
            Not available yet
          </button>
        )
      ) : connected ? (
        <>
          <button
            type="button"
            onClick={onDisconnect}
            disabled={loading}
            className="btn-secondary"
            style={{ flex: 1, padding: '10px', fontSize: '14px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', border: '1px solid #ef4444', color: 'var(--danger-text, #dc2626)' }}
          >
            {loading ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : 'Disconnect'}
          </button>
          <button
            type="button"
            onClick={onConfigure}
            className="btn-secondary"
            aria-label={`Configure ${title}`}
            title={`Configure ${title}`}
            style={{ width: '44px', minHeight: '44px', padding: '0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <SettingsIcon size={16} aria-hidden="true" />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={onConnect}
          disabled={loading}
          className="btn-primary"
          style={{
            flex: 1,
            background: color,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            boxShadow: `0 4px 12px ${color}30`
          }}
        >
          {loading ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <>Connect Service <ArrowRight size={16} aria-hidden="true" /></>}
        </button>
      )}
    </div>
  </motion.div>
);

// Only Google Sheets has a backend integration (the token-authenticated import webhook).
// The rest are listed honestly as "Coming soon" until the backend supports them.
const APPS = [
  {
    id: 'sheets',
    icon: FileSpreadsheet,
    title: "Google Sheets",
    description: "Import new rows from a Google Sheet (e.g. Meta lead-ad exports) as leads automatically, via a secure Apps Script webhook.",
    color: "#0f9d58"
  },
  {
    id: 'gmail',
    icon: Mail,
    title: "Gmail / Outlook",
    description: "Sync your business emails and track every interaction directly in the lead timeline.",
    color: "#3b82f6",
    comingSoon: true
  },
  {
    id: 'whatsapp',
    icon: MessageSquare,
    title: "WhatsApp Business",
    description: "Send template messages to leads and keep the conversation history on the lead record.",
    color: "#25d366",
    comingSoon: true
  },
  {
    id: 'sms',
    icon: Smartphone,
    title: "SMS Gateway",
    description: "Send personalized SMS follow-ups and automated reminders to improve conversion rates.",
    color: "#8b5cf6",
    comingSoon: true
  },
  {
    id: 'zapier',
    icon: Zap,
    title: "Zapier",
    description: "Connect the CRM with other apps using automation workflows.",
    color: "#ff4f00",
    comingSoon: true
  },
  {
    id: 'webhooks',
    icon: Globe,
    title: "Webhooks",
    description: "Send lead events to your own applications using signed REST webhooks.",
    color: "#0ea5e9",
    comingSoon: true
  },
  {
    id: 'recaptcha',
    icon: ShieldCheck,
    title: "reCAPTCHA v3",
    description: "Protect lead-capture forms from spam and bots.",
    color: "#4285f4",
    comingSoon: true
  },
  {
    id: 'facebook',
    icon: Facebook,
    title: "Facebook Lead Ads",
    description: "Receive Facebook / Instagram lead-ad submissions directly in the pipeline. (Today: export them to Google Sheets and use the Sheets import.)",
    color: "#1877f2",
    comingSoon: true
  },
  {
    id: 'slack',
    icon: Slack,
    title: "Slack Alerts",
    description: "Get notified in Slack when a new lead is assigned.",
    color: "#4a154b",
    comingSoon: true
  },
  {
    id: 'calendar',
    icon: Calendar,
    title: "Google Calendar",
    description: "Sync CRM follow-ups with your personal calendar.",
    color: "#ea4335",
    comingSoon: true
  },
  {
    id: 'stripe',
    icon: CreditCard,
    title: "Stripe",
    description: "Collect fees and track payments on the lead record.",
    color: "#6772e5",
    comingSoon: true
  }
];

const Integrations = () => {
  const navigate = useNavigate();
  const [integrations, setIntegrations] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [togglingProvider, setTogglingProvider] = React.useState(null);
  const [sheetsModalOpen, setSheetsModalOpen] = React.useState(false);
  const { can } = useAuth();
  const canManage = can('settings.integrations');

  const fetchIntegrations = async () => {
    try {
      const res = await api.get('integrations/');
      setIntegrations(Array.isArray(res.data) ? res.data : (res.data?.results || []));
    } catch (err) {
      toast.error(err?.response?.data?.detail || 'Could not load integrations.');
    } finally {
      setLoading(false);
    }
  };

  React.useEffect(() => {
    if (!canManage) { setLoading(false); return; }
    fetchIntegrations();
  }, [canManage]);

  const handleDisconnect = async (app) => {
    const ok = await confirmDialog({
      title: app.comingSoon ? `Remove ${app.title} settings?` : `Disconnect ${app.title}?`,
      message: app.id === 'sheets'
        ? 'New rows sent by your Google Sheet will be rejected until you connect again.'
        : 'The saved settings will be marked as disconnected.',
      confirmText: app.comingSoon ? 'Remove' : 'Disconnect',
      danger: true,
    });
    if (!ok) return;
    setTogglingProvider(app.id);
    try {
      // The toggle endpoint flips is_connected when no config_data is sent
      await api.post(`integrations/${app.id}/toggle/`);
      toast.success(`${app.title} disconnected`);
      await fetchIntegrations();
    } catch (err) {
      toast.error(err?.response?.data?.detail || `Failed to disconnect ${app.title}`);
    } finally {
      setTogglingProvider(null);
    }
  };

  if (!canManage) {
    return (
      <div className="page-container">
        <div className="glass-card" role="alert" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <h1 style={{ fontSize: '22px', marginBottom: '8px' }}>No access</h1>
          <p style={{ color: 'var(--text-secondary)' }}>You don't have permission to manage integrations. Ask an administrator if you need it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <button
        type="button"
        onClick={() => navigate('/settings')}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          background: 'none',
          color: 'var(--text-secondary)',
          marginBottom: '24px',
          fontWeight: '500'
        }}
      >
        <ArrowLeft size={18} aria-hidden="true" /> Back to Settings
      </button>

      <motion.header
        initial={{ opacity: 0, x: -20 }}
        animate={{ opacity: 1, x: 0 }}
        style={{ marginBottom: '48px' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', marginBottom: '8px' }}>
          <div style={{ padding: '10px', background: 'var(--brand-blue)', borderRadius: '12px', color: 'white' }}>
            <Zap size={24} aria-hidden="true" />
          </div>
          <h1 style={{ fontSize: '32px', fontWeight: '800' }}>Apps & Integrations</h1>
        </div>
        <p style={{ color: 'var(--text-secondary)', fontSize: '16px', maxWidth: '640px' }}>
          Connect the tools your team uses. Google Sheets import is available today; the others are planned and marked "Coming soon".
        </p>
      </motion.header>

      {loading ? (
        <div className="integration-grid" aria-busy="true">
          {[1,2,3,4,5,6].map(i => (
            <div key={i} className="glass-card animate-pulse" style={{ height: '280px', background: 'rgba(255,255,255,0.05)' }}></div>
          ))}
        </div>
      ) : (
        <div className="integration-grid" style={{ paddingBottom: '40px' }}>
          {APPS.map((app, index) => {
            const statusEntry = integrations.find(i => i.provider === app.id);
            const isConnected = statusEntry ? statusEntry.is_connected : false;

            return (
              <IntegrationCard
                key={app.id}
                {...app}
                connected={isConnected}
                delay={index * 0.05}
                onConnect={() => app.id === 'sheets' && setSheetsModalOpen(true)}
                onConfigure={() => app.id === 'sheets' && setSheetsModalOpen(true)}
                onDisconnect={() => handleDisconnect(app)}
                loading={togglingProvider === app.id}
              />
            );
          })}
        </div>
      )}

      <GoogleSheetsModal
        isOpen={sheetsModalOpen}
        onClose={() => setSheetsModalOpen(false)}
        onRefresh={fetchIntegrations}
      />
    </div>
  );
};

export default Integrations;
