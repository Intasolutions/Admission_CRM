import React from 'react';
import { Settings as SettingsIcon, Users, KeyRound, Bell, Database, Globe, Library, Plug, Zap, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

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
      background: comingSoon ? 'var(--bg-tertiary, #f1f5f9)' : 'var(--accent-soft)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      color: comingSoon ? 'var(--text-secondary)' : 'var(--accent-primary)'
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

// Each card is shown only when the user holds the permission for that page.
const CARDS = [
  {
    perm: 'users.view',
    icon: Users,
    title: 'Users',
    description: 'Add people, reset passwords, activate or deactivate accounts and assign roles.',
    to: '/settings/users',
  },
  {
    perm: 'roles.view',
    icon: KeyRound,
    title: 'Roles & Permissions',
    description: 'Decide what each role can see and do, which leads they see, and exceptions for individual people.',
    to: '/settings/roles',
  },
  {
    perm: 'settings.custom_fields',
    icon: Database,
    title: 'Custom Fields',
    description: 'The shared list of extra lead fields. Choose which pipelines use each one.',
    to: '/settings/custom-fields',
  },
  {
    perm: 'settings.stages',
    icon: Globe,
    title: 'Pipelines',
    description: 'Create pipelines. Each one has its own stages, order and colours, and its own form fields.',
    to: '/settings/pipelines',
  },
  {
    perm: 'settings.stages',
    icon: Library,
    title: 'Stage library',
    description: 'Every stage in one searchable list. Pipelines take copies of them, and you can update the pipelines together.',
    to: '/settings/stage-library',
  },
  {
    perm: 'settings.lost_reasons',
    icon: Globe,
    title: 'Lost Reasons',
    description: 'Edit the standard list of reasons staff choose when a lead is marked Lost.',
    to: '/settings/lost-reasons',
  },
  {
    perm: 'catalog.manage',
    icon: Globe,
    title: 'Colleges, Courses and Website',
    description: 'Add colleges, courses, fees and brochures. Active items appear on the public website at once.',
    to: '/settings/catalog',
  },
  {
    perm: 'incentives.view_all',
    icon: Globe,
    title: 'Incentives',
    description: 'Course amounts, how each amount is split, and who earns shared shares.',
    to: '/settings/incentives',
  },
  {
    perm: 'settings.workflows',
    icon: Zap,
    title: 'Workflows',
    description: 'Set up automatic stage transitions and follow-up task creation.',
    to: '/settings/workflows',
  },
  {
    perm: 'settings.integrations',
    icon: Plug,
    title: 'Integrations',
    description: 'Import leads from Google Sheets. More integrations are planned.',
    to: '/settings/integrations',
  },
];

const Settings = () => {
  const { can } = useAuth();
  const visible = CARDS.filter((c) => can(c.perm));

  return (
    <div className="page-container">
      <header style={{ marginBottom: '40px' }}>
        <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>System Settings</h1>
        <p style={{ color: 'var(--text-secondary)' }}>Configure your CRM preferences and manage modules.</p>
      </header>

      {visible.length === 0 && (
        <p className="glass-card" style={{ color: 'var(--text-secondary)' }}>
          You don&apos;t have access to any settings yet. Ask an administrator if you need it.
        </p>
      )}

      <div className="integration-grid">
        {visible.map(({ perm, ...card }) => (
          <SettingsCard key={perm} {...card} />
        ))}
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
};

export default Settings;
