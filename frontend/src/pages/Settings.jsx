import React from 'react';
import { Settings as SettingsIcon, Shield, Bell, Database, Globe, Plug, Zap, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

const cardStyle = {
  display: 'flex',
  gap: '20px',
  alignItems: 'flex-start',
  textDecoration: 'none',
  color: 'inherit',
  height: '100%',
};

const CardBody = ({ icon: Icon, title, description, comingSoon }) => (
  <>
    <div style={{
      width: '48px',
      height: '48px',
      flexShrink: 0,
      borderRadius: '12px',
      background: 'rgba(30, 58, 138, 0.05)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: comingSoon ? 'var(--text-secondary)' : 'var(--brand-blue)'
    }}>
      <Icon size={24} aria-hidden="true" />
    </div>
    <div style={{ flex: 1, minWidth: 0 }}>
      <h3 style={{ fontSize: '16px', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        {title}
        {comingSoon && (
          <span style={{ fontSize: '11px', fontWeight: '700', padding: '2px 8px', borderRadius: '999px', background: 'var(--bg-tertiary, #f1f5f9)', color: 'var(--text-secondary)' }}>
            Coming soon
          </span>
        )}
      </h3>
      <p style={{ fontSize: '14px', color: 'var(--text-secondary)' }}>{description}</p>
    </div>
    {!comingSoon && <ChevronRight size={18} aria-hidden="true" style={{ color: 'var(--text-secondary)', flexShrink: 0, alignSelf: 'center' }} />}
  </>
);

// Clickable cards are real links (keyboard + screen-reader accessible). Cards without a page
// yet are rendered as non-interactive "Coming soon" items.
const SettingsCard = ({ to, comingSoon, ...props }) => {
  if (comingSoon || !to) {
    return (
      <div className="glass-card" aria-disabled="true" style={{ ...cardStyle, opacity: 0.7, cursor: 'default' }}>
        <CardBody {...props} comingSoon />
      </div>
    );
  }
  return (
    <Link to={to} className="glass-card interactive" style={cardStyle}>
      <CardBody {...props} />
    </Link>
  );
};

const Settings = () => (
  <div className="page-container">
    <header style={{ marginBottom: '40px' }}>
      <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>System Settings</h1>
      <p style={{ color: 'var(--text-secondary)' }}>Configure your CRM preferences and manage modules.</p>
    </header>

    <div className="integration-grid">
      <SettingsCard
        icon={Shield}
        title="Users & Roles"
        description="Add users, set their roles and lost-leads (LST) access."
        to="/settings/users"
      />
      <SettingsCard
        icon={Database}
        title="Custom Fields"
        description="Create and manage extra fields for leads."
        to="/settings/custom-fields"
      />
      <SettingsCard
        icon={Globe}
        title="Lead Stages"
        description="Configure the admission pipeline stages, order and colors."
        to="/settings/stages"
      />
      <SettingsCard
        icon={Zap}
        title="Automation"
        description="Set up automatic stage transitions and follow-up task creation."
        to="/settings/workflows"
      />
      <SettingsCard
        icon={Plug}
        title="Integrations"
        description="Import leads from Google Sheets. More integrations are planned."
        to="/settings/integrations"
      />
      <SettingsCard
        icon={Bell}
        title="Notifications"
        description="Email and push alerts for follow-ups and new leads."
        comingSoon
      />
      <SettingsCard
        icon={SettingsIcon}
        title="General Configuration"
        description="System-wide settings, branding, and default preferences."
        comingSoon
      />
    </div>
  </div>
);

export default Settings;
