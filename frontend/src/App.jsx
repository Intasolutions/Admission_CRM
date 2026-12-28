import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation, useNavigate, matchPath, Link } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import { BRAND_NAME, BRAND_TAG } from './constants/brand';
import {
  LayoutDashboard, Users, LogOut, SquareKanban,
  Megaphone, ChartColumn, Menu, X, Archive, Bell, Search, ListChecks, ShieldAlert,
  KeyRound, PieChart, Upload, ChevronDown, UserCog, Layers, Library, SlidersHorizontal, Workflow, Plug, Wallet, Landmark, PhoneCall
} from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import NotificationManager from './components/NotificationManager';
import usePipelines from './features/pipelines/usePipelines';
import Login from './pages/Login';

// Route-level code splitting: each page (and the heavy libraries only it uses,
// such as recharts) loads on first visit to that page.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MarketerDashboard = lazy(() => import('./pages/MarketerDashboard'));
const Leads = lazy(() => import('./pages/Leads'));
const LeadDetails = lazy(() => import('./pages/LeadDetails'));
const Pipeline = lazy(() => import('./pages/Pipeline'));
const Settings = lazy(() => import('./pages/Settings'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const PipelineSettings = lazy(() => import('./pages/PipelineSettings'));
const PipelineDetail = lazy(() => import('./pages/PipelineDetail'));
const StageLibrary = lazy(() => import('./pages/StageLibrary'));
const CustomFieldSettings = lazy(() => import('./pages/CustomFieldSettings'));
const WorkflowSettings = lazy(() => import('./pages/WorkflowSettings'));
const Integrations = lazy(() => import('./pages/Integrations'));
const Campaigns = lazy(() => import('./pages/Campaigns'));
const Reports = lazy(() => import('./pages/Reports'));
const InternalTasks = lazy(() => import('./pages/InternalTasks'));
const LostTaskReport = lazy(() => import('./pages/LostTaskReport'));
const CallLists = lazy(() => import('./pages/CallLists'));
const BulkUpload = lazy(() => import('./pages/BulkUpload'));
const LostVault = lazy(() => import('./pages/LostVault'));
const LostReasonSettings = lazy(() => import('./pages/LostReasonSettings'));
const Incentives = lazy(() => import('./pages/Incentives'));
const MyEarnings = lazy(() => import('./pages/MyEarnings'));
const Finance = lazy(() => import('./pages/Finance'));
const RolesPermissions = lazy(() => import('./pages/RolesPermissions'));
const Catalog = lazy(() => import('./pages/Catalog'));
const PortalShell = lazy(() => import('./pages/portal/PortalShell'));
const PartnerLeads = lazy(() => import('./pages/portal/PartnerLeads'));
const PartnerSubmit = lazy(() => import('./pages/portal/PartnerSubmit'));
const PartnerEarnings = lazy(() => import('./pages/portal/PartnerEarnings'));
const StudentHome = lazy(() => import('./pages/portal/StudentHome'));
const PublicLayout = lazy(() => import('./pages/public/PublicLayout'));
const SiteHome = lazy(() => import('./pages/public/SiteHome'));
const SiteColleges = lazy(() => import('./pages/public/SiteColleges'));
const SiteCollege = lazy(() => import('./pages/public/SiteCollege'));
const SiteCourses = lazy(() => import('./pages/public/SiteCourses'));
const SiteCourse = lazy(() => import('./pages/public/SiteCourse'));
const SiteCompare = lazy(() => import('./pages/public/SiteCompare'));

const APP_NAME = BRAND_NAME;

// Most specific patterns first.
const ROUTE_TITLES = [
  ['/login', 'Sign in'],
  ['/partner', 'My referrals'],
  ['/partner/submit', 'Refer a student'],
  ['/partner/earnings', 'My earnings'],
  ['/student', 'My admission journey'],
  ['/settings/catalog', 'Colleges, Courses and Website'],
  ['/settings/incentives', 'Incentives'],
  ['/settings/lost-reasons', 'Lost Reasons'],
  ['/lost-vault', 'Lost Vault'],
  ['/my-earnings', 'My Earnings'],
  ['/finance', 'Finance'],
  ['/leads/upload', 'Bulk Upload'],
  ['/call-lists', 'Call lists'],
  ['/leads/:id', 'Lead Details'],
  ['/leads', 'All Leads'],
  ['/pipeline', 'Pipeline'],
  ['/campaigns', 'Campaigns'],
  ['/reports', 'Reports'],
  ['/tasks', 'Tasks'],
  ['/archive', 'Lost & Next Intake'],
  ['/marketing', 'Marketing Analytics'],
  ['/settings/roles', 'Roles & Permissions'],
  ['/settings/pipelines/:id', 'Pipeline'],
  ['/settings/pipelines', 'Pipelines'],
  ['/settings/stage-library', 'Stage library'],
  ['/settings/stages', 'Pipelines'],
  ['/settings/users', 'Users'],
  ['/settings/custom-fields', 'Custom Fields'],
  ['/settings/workflows', 'Workflows'],
  ['/settings/integrations', 'Integrations'],
  ['/settings', 'Settings'],
  ['/', 'Dashboard'],
];

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

const useDocumentTitle = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname.startsWith('/site')) return; // the public website sets its own titles
    const match = ROUTE_TITLES.find(([pattern]) => matchPath({ path: pattern, end: true }, pathname));
    document.title = match ? `${match[1]} · ${APP_NAME}` : `Page not found · ${APP_NAME}`;
  }, [pathname]);
};

const PageLoader = () => (
  <div role="status" aria-live="polite" style={{ padding: '48px 24px', textAlign: 'center', color: '#475569', fontSize: '14px' }}>
    Loading…
  </div>
);

// The old "Pipeline Stages" address now opens the stages of the default pipeline
const StagesRedirect = () => {
  const { defaultPipeline, loading } = usePipelines();
  if (loading) return <PageLoader />;
  return <Navigate to={defaultPipeline ? `/settings/pipelines/${defaultPipeline.id}?tab=stages` : '/settings/pipelines'} replace />;
};

const MessagePage = ({ icon: Icon, title, message }) => (
  <div className="page-container" style={{ textAlign: 'center', paddingTop: '80px' }}>
    <Icon size={40} color="#475569" aria-hidden="true" style={{ margin: '0 auto 16px' }} />
    <h1 style={{ fontSize: '22px', fontWeight: 700, color: '#0f172a', marginBottom: '8px' }}>{title}</h1>
    <p style={{ color: '#475569', marginBottom: '24px' }}>{message}</p>
    <Link to="/" className="btn-primary" style={{ display: 'inline-block', padding: '10px 20px', textDecoration: 'none' }}>
      Back to dashboard
    </Link>
  </div>
);

const NotFound = () => (
  <MessagePage icon={Search} title="Page not found" message="The page you are looking for does not exist or has moved." />
);

const AccessDenied = () => (
  <MessagePage icon={ShieldAlert} title="Access denied" message="You do not have permission to view this page." />
);

// Permission codes that open the Settings hub (spec §8).
const SETTINGS_HUB_PERMS = [
  'settings.stages', 'settings.custom_fields', 'settings.workflows', 'settings.integrations',
  'settings.lost_reasons', 'users.view', 'roles.view',
];

// Route guard: `perm` must be granted (or any of `anyOf`). Same checks the sidebar uses.
const RequirePerm = ({ perm, anyOf }) => {
  const { can, canAny } = useAuth();
  const allowed = anyOf ? canAny(anyOf) : can(perm);
  return allowed ? <Outlet /> : <AccessDenied />;
};

// First page the user may open, in the spec's order: Dashboard → Leads → Tasks.
const landingPath = (can) => {
  if (can('dashboard.view')) return '/';
  if (can('leads.view')) return '/leads';
  if (can('tasks.view')) return '/tasks';
  return null;
};

// Sidebar navigation, grouped by what people do day to day:
//   daily work first, then the lead workflow, then marketing/analytics, then settings.
// `perm` is the permission needed to see the item (same check as the route guard).
// `match` decides when the item is highlighted (defaults to the path and its sub-pages).
const NAV_GROUPS = [
  {
    id: 'home',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard', perm: 'dashboard.view', match: (p) => p === '/' },
      { to: '/tasks', icon: ListChecks, label: 'Tasks', perm: 'tasks.view' },
    ],
  },
  {
    id: 'leads',
    label: 'Admissions',
    items: [
      // Lead detail pages (/leads/123) belong to "All Leads"; the import page has its own item.
      { to: '/leads', icon: Users, label: 'All Leads', perm: 'leads.view', match: (p) => p === '/leads' || /^\/leads\/\d+/.test(p) },
      { to: '/pipeline', icon: SquareKanban, label: 'Pipeline', perm: 'pipeline.view' },
      { to: '/call-lists', icon: PhoneCall, label: 'Call lists', perm: 'leads.view' },
      { to: '/archive', icon: Archive, label: 'Lost & Next Intake', perm: 'reports.lost' },
      { to: '/lost-vault', icon: ShieldAlert, label: 'Lost Vault', perm: 'vault.view' },
      { to: '/leads/upload', icon: Upload, label: 'Bulk Upload', perm: 'leads.import' },
      { to: '/my-earnings', icon: Wallet, label: 'My Earnings', perm: 'incentives.view_own' },
      { to: '/finance', icon: Landmark, label: 'Finance', perm: 'finance.view_ledger' },
    ],
  },
  {
    id: 'growth',
    label: 'Marketing & Reports',
    items: [
      { to: '/reports', icon: ChartColumn, label: 'Reports', perm: 'reports.view', anyOf: ['reports.view', 'finance.view_ledger'] },
      { to: '/campaigns', icon: Megaphone, label: 'Campaigns', perm: 'campaigns.view' },
      { to: '/marketing', icon: PieChart, label: 'Marketing Analytics', perm: 'reports.marketing' },
    ],
  },
  {
    id: 'settings',
    label: 'Settings',
    collapsedByDefault: true,
    items: [
      { to: '/settings/users', icon: UserCog, label: 'Users', perm: 'users.view' },
      { to: '/settings/roles', icon: KeyRound, label: 'Roles & Permissions', perm: 'roles.view' },
      { to: '/settings/pipelines', icon: Layers, label: 'Pipelines', perm: 'settings.stages' },
      { to: '/settings/stage-library', icon: Library, label: 'Stage library', perm: 'settings.stages' },
      { to: '/settings/custom-fields', icon: SlidersHorizontal, label: 'Custom Fields', perm: 'settings.custom_fields' },
      { to: '/settings/workflows', icon: Workflow, label: 'Workflows', perm: 'settings.workflows' },
      { to: '/settings/integrations', icon: Plug, label: 'Integrations', perm: 'settings.integrations' },
    ],
  },
];

const NAV_COLLAPSE_KEY = 'crm.nav.collapsed';

const isItemActive = (item, pathname) =>
  item.match ? item.match(pathname) : pathname === item.to || pathname.startsWith(`${item.to}/`);

const readCollapsed = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(NAV_COLLAPSE_KEY));
    if (saved && typeof saved === 'object') return saved;
  } catch { /* ignore bad storage */ }
  return Object.fromEntries(NAV_GROUPS.filter((g) => g.collapsedByDefault).map((g) => [g.id, true]));
};

const SidebarLink = ({ item, active }) => {
  const Icon = item.icon;
  return (
    <Link to={item.to} className={`nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
      <Icon size={18} className="nav-link__icon" aria-hidden="true" />
      <span className="nav-link__label">{item.label}</span>
    </Link>
  );
};

const SidebarNav = ({ onNavigate }) => {
  const { can, canAny } = useAuth();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);

  const toggleGroup = (id) => {
    setCollapsed((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try { localStorage.setItem(NAV_COLLAPSE_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
      return next;
    });
  };

  return (
    <nav aria-label="Primary" style={{ flex: 1, padding: '8px 0' }} onClick={onNavigate}>
      {NAV_GROUPS.map((group) => {
        const items = group.items.filter((item) => (item.anyOf ? canAny(item.anyOf) : can(item.perm)));
        if (items.length === 0) return null;
        const hasActive = items.some((item) => isItemActive(item, pathname));
        // A group that holds the current page always stays open.
        const open = !group.label || hasActive || !collapsed[group.id];
        const listId = `nav-group-${group.id}`;
        return (
          <div key={group.id} className="nav-group">
            {group.label && (
              <button
                type="button"
                className="nav-group__toggle"
                aria-expanded={open}
                aria-controls={listId}
                onClick={(e) => { e.stopPropagation(); if (!hasActive) toggleGroup(group.id); }}
                title={hasActive ? 'Contains the current page' : undefined}
              >
                <span>{group.label}</span>
                <ChevronDown size={14} className="nav-group__chevron" aria-hidden="true" />
              </button>
            )}
            {open && (
              <div id={listId}>
                {items.map((item) => (
                  <SidebarLink key={item.to} item={item} active={isItemActive(item, pathname)} />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
};

const formatReminderDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};

const ReminderBell = ({ reminders, overdueCount, onOpen }) => {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const toggle = () => {
    if (!open) onOpen();
    setOpen(!open);
  };

  const label = overdueCount > 0
    ? `Reminders, ${overdueCount} overdue`
    : `Reminders, ${reminders.length} pending`;

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-label={label}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls="reminder-panel"
        style={{ position: 'relative', background: '#f8fafc', border: '1px solid #e2e8f0', width: '38px', height: '38px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#475569', cursor: 'pointer' }}
      >
        <Bell size={18} aria-hidden="true" />
        {overdueCount > 0 && (
          <span aria-hidden="true" style={{ position: 'absolute', top: '-6px', right: '-6px', minWidth: '18px', height: '18px', padding: '0 4px', background: '#dc2626', color: '#ffffff', borderRadius: '9px', fontSize: '10px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid white' }}>
            {overdueCount > 99 ? '99+' : overdueCount}
          </span>
        )}
      </button>

      {open && (
        <div
          id="reminder-panel"
          role="region"
          aria-label="Pending reminders"
          style={{ position: 'absolute', right: 0, top: '46px', width: '340px', maxWidth: 'calc(100vw - 32px)', maxHeight: '420px', overflowY: 'auto', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 12px 32px rgba(15, 23, 42, 0.12)', zIndex: 60 }}
        >
          <div style={{ padding: '12px 16px', borderBottom: '1px solid #f1f5f9', fontSize: '13px', fontWeight: 700, color: '#0f172a' }}>
            Pending reminders {reminders.length > 0 && <span style={{ color: '#475569', fontWeight: 500 }}>({reminders.length})</span>}
          </div>
          {reminders.length === 0 ? (
            <p style={{ padding: '20px 16px', fontSize: '13px', color: '#475569', margin: 0 }}>You're all caught up.</p>
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {reminders.slice(0, 20).map((rem) => (
                <li key={rem.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate(`/leads/${rem.lead}`);
                    }}
                    style={{ width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '10px 16px', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: '2px' }}
                  >
                    <span style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#0f172a' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rem.lead_name || 'Lead'}</span>
                      {rem.isOverdue && <span style={{ color: '#b91c1c', fontSize: '11px', fontWeight: 700, flexShrink: 0 }}>Overdue</span>}
                    </span>
                    {rem.note && <span style={{ fontSize: '12px', color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rem.note}</span>}
                    <span style={{ fontSize: '11px', color: '#475569' }}>{formatReminderDate(rem.scheduled_at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

const HeaderSearch = () => {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [term, setTerm] = useState('');

  // Ctrl+K / Cmd+K focuses the search box from anywhere in the app.
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const onSubmit = (e) => {
    e.preventDefault();
    const q = term.trim();
    navigate(q ? `/leads?search=${encodeURIComponent(q)}` : '/leads');
    inputRef.current?.blur();
  };

  return (
    <form role="search" onSubmit={onSubmit} style={{ position: 'relative', width: '100%' }}>
      <Search size={15} aria-hidden="true" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#475569', pointerEvents: 'none' }} />
      <input
        ref={inputRef}
        type="search"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder="Search leads…"
        aria-label="Search leads by name, email or phone"
        aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
        style={{
          width: '100%',
          height: '36px',
          background: '#f1f5f9',
          border: '1px solid transparent',
          borderRadius: '8px',
          paddingLeft: '36px',
          paddingRight: '60px',
          fontSize: '13px',
          color: '#0f172a',
          outline: 'none',
          transition: 'background 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease'
        }}
        onFocus={e => {
          e.currentTarget.style.background = '#ffffff';
          e.currentTarget.style.borderColor = '#2563eb';
          e.currentTarget.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.15)';
        }}
        onBlur={e => {
          e.currentTarget.style.background = '#f1f5f9';
          e.currentTarget.style.borderColor = 'transparent';
          e.currentTarget.style.boxShadow = 'none';
        }}
      />
      <kbd aria-hidden="true" style={{
        position: 'absolute',
        right: '10px',
        top: '50%',
        transform: 'translateY(-50%)',
        background: '#ffffff',
        border: '1px solid #cbd5e1',
        borderRadius: '4px',
        padding: '2px 6px',
        fontSize: '10px',
        color: '#475569',
        fontWeight: '700',
        fontFamily: 'inherit',
        pointerEvents: 'none'
      }}>
        {IS_MAC ? '⌘ K' : 'Ctrl K'}
      </kbd>
    </form>
  );
};

const AppShell = ({ user, logout }) => {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [reminders, setReminders] = useState([]);
  const [overdueCount, setOverdueCount] = useState(0);
  const [reminderRefreshKey, setReminderRefreshKey] = useState(0);
  const [today] = useState(() => new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
  const menuButtonRef = useRef(null);

  const handleReminders = useCallback((list) => {
    const now = Date.now();
    const items = list
      .map((rem) => ({ ...rem, isOverdue: new Date(rem.scheduled_at).getTime() <= now }))
      .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    setReminders(items);
    setOverdueCount(items.filter((r) => r.isOverdue).length);
  }, []);

  const refreshReminders = useCallback(() => setReminderRefreshKey((k) => k + 1), []);

  const closeMenu = useCallback(() => setIsMobileMenuOpen(false), []);

  useEffect(() => {
    if (!isMobileMenuOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsMobileMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isMobileMenuOpen]);

  const { can } = useAuth();

  return (
    <div className="app-container">
      <NotificationManager onReminders={handleReminders} refreshKey={reminderRefreshKey} />

      {/* Mobile header (shown under 1024px by .mobile-header) */}
      <div className="mobile-header" style={{
        display: 'none',
        padding: '6px 20px',
        minHeight: '60px',
        background: '#ffffff',
        borderBottom: '1px solid #e2e8f0',
        justifyContent: 'space-between',
        alignItems: 'center',
        position: 'sticky',
        top: 0,
        zIndex: 50
      }}>
        <img src="/img/logo.webp" alt={APP_NAME} width="56" height="48" />
        <button
          ref={menuButtonRef}
          type="button"
          onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={isMobileMenuOpen}
          aria-controls="app-sidebar"
          style={{ padding: '8px', background: '#f1f5f9', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          {isMobileMenuOpen ? <X size={22} color="#0f172a" aria-hidden="true" /> : <Menu size={22} color="#0f172a" aria-hidden="true" />}
        </button>
      </div>

      {/* Mobile drawer backdrop */}
      {isMobileMenuOpen && (
        <div
          aria-hidden="true"
          onClick={closeMenu}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.4)',
            backdropFilter: 'blur(4px)',
            zIndex: 999
          }}
        />
      )}

      {/* Sidebar: a static column on desktop, a fixed slide-in drawer under 1024px.
          Positioning lives in CSS (.sidebar / .sidebar.open), not inline. */}
      <aside
        id="app-sidebar"
        aria-label="Main navigation"
        className={`sidebar${isMobileMenuOpen ? ' open mobile-open' : ''}`}
        style={{
          flex: '0 0 256px',
          padding: '20px 14px 16px',
          flexDirection: 'column',
          background: 'var(--sidebar-bg)',
          overflowY: 'auto'
        }}
      >
        <div className="sidebar-brand mobile-hide">
          <img src="/img/logo.webp" alt="" width="48" height="48" className="sidebar-brand__logo" />
          <div style={{ minWidth: 0 }}>
            <div className="sidebar-brand__name">{APP_NAME}</div>
            <div className="sidebar-brand__tag">{BRAND_TAG}</div>
          </div>
        </div>

        <SidebarNav onNavigate={closeMenu} />

        <div className="sidebar-user">
          <div className="sidebar-user__avatar" aria-hidden="true">
            {user.username?.[0]?.toUpperCase() || 'U'}
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <p className="sidebar-user__name">{user.first_name ? `${user.first_name} ${user.last_name || ''}`.trim() : user.username}</p>
            <p className="sidebar-user__role">
              <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', flexShrink: 0, background: user.role_color || 'var(--sidebar-indicator)' }} />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.role_name || 'User'}</span>
            </p>
          </div>
          <button type="button" onClick={logout} aria-label="Log out" title="Log out" className="sidebar-logout">
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </aside>

      <main id="main-content" style={{ flex: 1, minWidth: 0, overflowY: 'auto', background: '#f8fafc', position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <header className="mobile-hide" style={{
          height: '64px',
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
          padding: '0 40px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          position: 'sticky',
          top: 0,
          zIndex: 20
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flex: 1, maxWidth: '320px' }}>
            {can('leads.view') && <HeaderSearch />}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <span style={{ color: '#475569', fontSize: '13px', fontWeight: '500' }}>{today}</span>
            <div aria-hidden="true" style={{ width: '1px', height: '20px', background: '#e2e8f0' }} />
            {can('reminders.view') && <ReminderBell reminders={reminders} overdueCount={overdueCount} onOpen={refreshReminders} />}
          </div>
        </header>

        <div style={{ flex: 1 }}>
          <Suspense fallback={<PageLoader />}>
            <Outlet />
          </Suspense>
        </div>
      </main>
    </div>
  );
};

// Outside users (partners, students) get their own small portal and never the staff app.
const PORTALS = {
  b2b_partner: {
    base: '/partner', title: 'Partner Portal',
    links: [{ to: '/partner', label: 'My referrals', end: true }, { to: '/partner/submit', label: 'Refer a student' }, { to: '/partner/earnings', label: 'My earnings' }],
  },
  student: {
    base: '/student', title: 'Student Portal',
    links: [{ to: '/student', label: 'My journey', end: true }],
  },
};

const ProtectedLayout = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  const portal = PORTALS[user.role];
  if (portal) {
    if (!location.pathname.startsWith(portal.base)) return <Navigate to={portal.base} replace />;
    return (
      <Suspense fallback={<PageLoader />}>
        <PortalShell title={portal.title} links={portal.links} user={user} logout={logout} />
      </Suspense>
    );
  }
  return <AppShell user={user} logout={logout} />;
};

// Portal pages are for that portal's users only (a staff member typing /partner sees "Access denied").
const RequireRole = ({ role }) => {
  const { user } = useAuth();
  return user?.role === role ? <Outlet /> : <AccessDenied />;
};

// Index route: the dashboard when permitted (users who only have marketing analytics get that
// dashboard), otherwise redirect to the first page the user may open.
const RootDashboard = () => {
  const { can } = useAuth();
  if (can('dashboard.view')) {
    return !can('reports.view') && can('reports.marketing') ? <MarketerDashboard /> : <Dashboard />;
  }
  const target = landingPath(can);
  if (target && target !== '/') return <Navigate to={target} replace />;
  return (
    <MessagePage
      icon={ShieldAlert}
      title="No pages available"
      message="Your role does not give you access to any page yet. Ask an administrator to update your permissions."
    />
  );
};

function App() {
  useDocumentTitle();

  return (
    <>
      <Toaster position="top-right" />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/site" element={<Suspense fallback={<PageLoader />}><PublicLayout /></Suspense>}>
          <Route index element={<SiteHome />} />
          <Route path="colleges" element={<SiteColleges />} />
          <Route path="colleges/:slug" element={<SiteCollege />} />
          <Route path="courses" element={<SiteCourses />} />
          <Route path="courses/:slug" element={<SiteCourse />} />
          <Route path="compare" element={<SiteCompare />} />
        </Route>
        <Route element={<ProtectedLayout />}>
          <Route index element={<RootDashboard />} />

          <Route element={<RequirePerm perm="leads.view" />}>
            <Route path="leads" element={<Leads />} />
            <Route path="leads/:id" element={<LeadDetails />} />
            <Route path="call-lists" element={<CallLists />} />
          </Route>
          <Route element={<RequirePerm perm="leads.import" />}>
            <Route path="leads/import" element={<Navigate to="/leads/upload" replace />} />
            <Route path="leads/upload" element={<BulkUpload />} />
          </Route>
          <Route element={<RequirePerm perm="pipeline.view" />}>
            <Route path="pipeline" element={<Pipeline />} />
          </Route>
          <Route element={<RequirePerm anyOf={['reports.view', 'finance.view_ledger']} />}>
            <Route path="reports" element={<Reports />} />
            <Route path="reports/insights" element={<Navigate to="/reports" replace />} />
          </Route>
          <Route element={<RequirePerm perm="reports.marketing" />}>
            <Route path="marketing" element={<MarketerDashboard />} />
          </Route>
          <Route element={<RequirePerm perm="tasks.view" />}>
            <Route path="tasks" element={<InternalTasks />} />
          </Route>
          <Route element={<RequirePerm perm="reports.lost" />}>
            <Route path="archive" element={<LostTaskReport />} />
          </Route>
          <Route element={<RequirePerm perm="vault.view" />}>
            <Route path="lost-vault" element={<LostVault />} />
          </Route>
          <Route element={<RequirePerm perm="incentives.view_own" />}>
            <Route path="my-earnings" element={<MyEarnings />} />
          </Route>
          <Route element={<RequirePerm perm="finance.view_ledger" />}>
            <Route path="finance" element={<Finance />} />
          </Route>
          <Route element={<RequirePerm perm="incentives.view_all" />}>
            <Route path="settings/incentives" element={<Incentives />} />
          </Route>
          <Route element={<RequireRole role="b2b_partner" />}>
            <Route path="partner" element={<PartnerLeads />} />
            <Route path="partner/submit" element={<PartnerSubmit />} />
            <Route path="partner/earnings" element={<PartnerEarnings />} />
          </Route>
          <Route element={<RequireRole role="student" />}>
            <Route path="student" element={<StudentHome />} />
          </Route>
          <Route element={<RequirePerm perm="catalog.manage" />}>
            <Route path="settings/catalog" element={<Catalog />} />
          </Route>
          <Route element={<RequirePerm perm="settings.lost_reasons" />}>
            <Route path="settings/lost-reasons" element={<LostReasonSettings />} />
          </Route>
          <Route element={<RequirePerm perm="campaigns.view" />}>
            <Route path="campaigns" element={<Campaigns />} />
          </Route>

          <Route element={<RequirePerm anyOf={SETTINGS_HUB_PERMS} />}>
            <Route path="settings" element={<Settings />} />
          </Route>
          <Route element={<RequirePerm perm="settings.stages" />}>
            <Route path="settings/pipelines" element={<PipelineSettings />} />
            <Route path="settings/pipelines/:id" element={<PipelineDetail />} />
            <Route path="settings/stage-library" element={<StageLibrary />} />
            <Route path="settings/stages" element={<StagesRedirect />} />
          </Route>
          <Route element={<RequirePerm perm="users.view" />}>
            <Route path="settings/users" element={<UserManagement />} />
          </Route>
          <Route element={<RequirePerm perm="roles.view" />}>
            <Route path="settings/roles" element={<RolesPermissions />} />
          </Route>
          <Route element={<RequirePerm perm="settings.custom_fields" />}>
            <Route path="settings/custom-fields" element={<CustomFieldSettings />} />
          </Route>
          <Route element={<RequirePerm perm="settings.workflows" />}>
            <Route path="settings/workflows" element={<WorkflowSettings />} />
          </Route>
          <Route element={<RequirePerm perm="settings.integrations" />}>
            <Route path="settings/integrations" element={<Integrations />} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}

export default App;
