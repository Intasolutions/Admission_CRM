import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, NavLink, Navigate, Outlet, useLocation, useNavigate, matchPath, Link } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import {
  LayoutDashboard, Users, Settings as SettingsIcon, LogOut, SquareKanban,
  Megaphone, ChartColumn, Menu, X, Archive, Bell, Search, ListChecks, ShieldAlert
} from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import NotificationManager from './components/NotificationManager';
import Login from './pages/Login';

// Route-level code splitting: each page (and the heavy libraries only it uses,
// such as recharts or papaparse) loads on first visit to that page.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const MarketerDashboard = lazy(() => import('./pages/MarketerDashboard'));
const Leads = lazy(() => import('./pages/Leads'));
const LeadDetails = lazy(() => import('./pages/LeadDetails'));
const ImportLeads = lazy(() => import('./pages/ImportLeads'));
const Pipeline = lazy(() => import('./pages/Pipeline'));
const Settings = lazy(() => import('./pages/Settings'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const LeadStageSettings = lazy(() => import('./pages/LeadStageSettings'));
const CustomFieldSettings = lazy(() => import('./pages/CustomFieldSettings'));
const WorkflowSettings = lazy(() => import('./pages/WorkflowSettings'));
const Integrations = lazy(() => import('./pages/Integrations'));
const Campaigns = lazy(() => import('./pages/Campaigns'));
const Reports = lazy(() => import('./pages/Reports'));
const InternalTasks = lazy(() => import('./pages/InternalTasks'));
const LostTaskReport = lazy(() => import('./pages/LostTaskReport'));

const APP_NAME = 'Admission CRM';

// Most specific patterns first.
const ROUTE_TITLES = [
  ['/login', 'Sign in'],
  ['/leads/import', 'Import Leads'],
  ['/leads/:id', 'Lead Details'],
  ['/leads', 'Leads'],
  ['/pipeline', 'Pipeline'],
  ['/campaigns', 'Campaigns'],
  ['/reports', 'Reports'],
  ['/tasks', 'Team Tasks'],
  ['/archive', 'Archive & Reports'],
  ['/settings/stages', 'Pipeline Stages'],
  ['/settings/users', 'User Management'],
  ['/settings/custom-fields', 'Custom Fields'],
  ['/settings/workflows', 'Workflows'],
  ['/settings/integrations', 'Integrations'],
  ['/settings', 'Settings'],
  ['/', 'Dashboard'],
];

const ROLE_LABELS = {
  admin: 'Admin',
  manager: 'Manager',
  marketer: 'Marketer',
  agent: 'Agent',
  sales: 'Sales Rep',
  developer: 'Developer',
};

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

const useDocumentTitle = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    const match = ROUTE_TITLES.find(([pattern]) => matchPath({ path: pattern, end: true }, pathname));
    document.title = match ? `${match[1]} · ${APP_NAME}` : `Page not found · ${APP_NAME}`;
  }, [pathname]);
};

const PageLoader = () => (
  <div role="status" aria-live="polite" style={{ padding: '48px 24px', textAlign: 'center', color: '#475569', fontSize: '14px' }}>
    Loading…
  </div>
);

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

// Same checks the sidebar uses to decide which links to show.
const canViewModule = (user, module) => user?.permissions?.[module]?.view !== false;

const RequireRole = ({ roles }) => {
  const { user } = useAuth();
  return roles.includes(user?.role) ? <Outlet /> : <AccessDenied />;
};

const RequireModule = ({ module }) => {
  const { user } = useAuth();
  return canViewModule(user, module) ? <Outlet /> : <AccessDenied />;
};

const SidebarLink = ({ to, icon: Icon, label, end = false }) => {
  const [isHovered, setIsHovered] = useState(false);

  return (
    <NavLink
      to={to}
      end={end}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={({ isActive }) => ({
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '8px 12px',
        borderRadius: '6px',
        background: isActive ? '#ffffff' : isHovered ? '#edf2f7' : 'transparent',
        color: isActive ? '#0f172a' : '#475569',
        border: isActive ? '1px solid #e2e8f0' : '1px solid transparent',
        boxShadow: isActive ? '0 1px 2px 0 rgba(15, 23, 42, 0.05)' : 'none',
        marginBottom: '4px',
        transition: 'background 0.1s ease',
        fontWeight: isActive ? '600' : '500',
        fontSize: '13.5px',
        textDecoration: 'none',
      })}
    >
      {({ isActive }) => (
        <>
          <Icon size={17} color={isActive ? '#0f172a' : '#475569'} aria-hidden="true" />
          <span style={{ flex: 1 }}>{label}</span>
        </>
      )}
    </NavLink>
  );
};

const sectionLabelStyle = { fontSize: '11px', fontWeight: '500', color: '#475569', padding: '16px 12px 6px 12px' };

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
          e.currentTarget.style.borderColor = '#7c3aed';
          e.currentTarget.style.boxShadow = '0 0 0 3px rgba(124, 58, 237, 0.15)';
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

  const isAdmin = user.role === 'admin';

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
          flex: '0 0 260px',
          borderRight: '1px solid #e2e8f0',
          padding: '24px 16px',
          flexDirection: 'column',
          background: '#f8fafc',
          overflowY: 'auto'
        }}
      >
        <div className="mobile-hide" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '24px', padding: '0 8px' }}>
          <img src="/img/logo.webp" alt={APP_NAME} width="65" height="56" />
          <span style={{ fontSize: '9px', fontWeight: '700', color: '#475569', border: '1px solid #e2e8f0', padding: '1px 5px', borderRadius: '4px', textTransform: 'uppercase', display: 'inline-block', background: '#ffffff' }}>Enterprise</span>
        </div>

        <nav style={{ flex: 1, padding: '12px 0' }} onClick={closeMenu}>
          <div style={{ ...sectionLabelStyle, paddingTop: '12px' }}>Workspace</div>
          <SidebarLink to="/" end icon={LayoutDashboard} label="Dashboard" />
          {canViewModule(user, 'leads') && <SidebarLink to="/leads" icon={Users} label="Leads" />}
          {canViewModule(user, 'pipeline') && <SidebarLink to="/pipeline" icon={SquareKanban} label="Pipeline" />}
          {isAdmin && <SidebarLink to="/campaigns" icon={Megaphone} label="Campaigns" />}

          <div style={sectionLabelStyle}>Analytics</div>
          {canViewModule(user, 'reports') && <SidebarLink to="/reports" icon={ChartColumn} label="Reports" />}

          <div style={sectionLabelStyle}>Operations</div>
          <SidebarLink to="/tasks" icon={ListChecks} label="Team Tasks" />
          <SidebarLink to="/archive" icon={Archive} label="Archive & Reports" />

          {isAdmin && (
            <>
              <div style={sectionLabelStyle}>Administrative</div>
              <SidebarLink to="/settings" icon={SettingsIcon} label="Settings" />
            </>
          )}
        </nav>

        <div style={{
          paddingTop: '16px',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingLeft: '8px',
          gap: '8px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
            <div aria-hidden="true" style={{
              width: '32px',
              height: '32px',
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '800',
              color: '#0f172a',
              fontSize: '12px',
              flexShrink: 0
            }}>
              {user.username?.[0]?.toUpperCase() || 'U'}
            </div>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.2 }}>{user.username}</p>
              <p style={{ fontSize: '10px', color: '#475569', textTransform: 'uppercase', fontWeight: '700', letterSpacing: '0.02em', marginTop: '1px' }}>
                {ROLE_LABELS[user.role] || 'User'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            aria-label="Log out"
            title="Log out"
            style={{
              width: '30px',
              height: '30px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#475569',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              flexShrink: 0
            }}
            onMouseEnter={e => {
              e.currentTarget.style.background = '#fef2f2';
              e.currentTarget.style.color = '#dc2626';
              e.currentTarget.style.borderColor = '#fee2e2';
            }}
            onMouseLeave={e => {
              e.currentTarget.style.background = '#ffffff';
              e.currentTarget.style.color = '#475569';
              e.currentTarget.style.borderColor = '#e2e8f0';
            }}
          >
            <LogOut size={14} aria-hidden="true" />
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
            <HeaderSearch />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <span style={{ color: '#475569', fontSize: '13px', fontWeight: '500' }}>{today}</span>
            <div aria-hidden="true" style={{ width: '1px', height: '20px', background: '#e2e8f0' }} />
            <ReminderBell reminders={reminders} overdueCount={overdueCount} onOpen={refreshReminders} />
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

const ProtectedLayout = () => {
  const { user, logout } = useAuth();
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <AppShell user={user} logout={logout} />;
};

const RootDashboard = () => {
  const { user } = useAuth();
  return user?.role === 'marketer' ? <MarketerDashboard /> : <Dashboard />;
};

function App() {
  useDocumentTitle();

  return (
    <>
      <Toaster position="top-right" />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<ProtectedLayout />}>
          <Route index element={<RootDashboard />} />

          <Route element={<RequireModule module="leads" />}>
            <Route path="leads" element={<Leads />} />
            <Route path="leads/import" element={<ImportLeads />} />
            <Route path="leads/:id" element={<LeadDetails />} />
          </Route>
          <Route element={<RequireModule module="pipeline" />}>
            <Route path="pipeline" element={<Pipeline />} />
          </Route>
          <Route element={<RequireModule module="reports" />}>
            <Route path="reports" element={<Reports />} />
          </Route>

          <Route path="tasks" element={<InternalTasks />} />
          <Route path="archive" element={<LostTaskReport />} />

          <Route element={<RequireRole roles={['admin']} />}>
            <Route path="campaigns" element={<Campaigns />} />
            <Route path="settings" element={<Settings />} />
            <Route path="settings/stages" element={<LeadStageSettings />} />
            <Route path="settings/users" element={<UserManagement />} />
            <Route path="settings/custom-fields" element={<CustomFieldSettings />} />
            <Route path="settings/workflows" element={<WorkflowSettings />} />
            <Route path="settings/integrations" element={<Integrations />} />
          </Route>

          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </>
  );
}

export default App;
