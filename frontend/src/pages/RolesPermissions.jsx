import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Grid3x3, History, Lock, ShieldCheck, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { confirmDialog } from '../components/ui/confirm';
import { apiErrorMessage } from '../api/errors';
import rbacApi from '../api/rbac';
import { useRbacCatalog } from '../features/rbac/useRbacCatalog';
import { Banner } from '../features/rbac/RbacControls';
import RolesList from '../features/rbac/RolesList';
import RoleEditor from '../features/rbac/RoleEditor';
import PermissionMatrix from '../features/rbac/PermissionMatrix';
import UsersAccess from '../features/rbac/UsersAccess';
import AuditLog from '../features/rbac/AuditLog';

const RolesPermissions = () => {
  const { user, can, refreshUser } = useAuth();
  const canView = can('roles.view');
  const canManage = can('roles.manage');
  const canViewUsers = can('users.view');
  const canEditUsers = can('users.edit');

  const [params, setParams] = useSearchParams();
  const catalog = useRbacCatalog(canView);
  const [roles, setRoles] = useState([]);
  const [rolesLoading, setRolesLoading] = useState(canView);
  const [rolesError, setRolesError] = useState('');
  const [rolesTick, setRolesTick] = useState(0);
  const dirtyRef = useRef(false);
  const tabRefs = useRef({});

  useEffect(() => {
    if (!canView) return undefined;
    let alive = true;
    rbacApi
      .listRoles()
      .then((list) => {
        if (!alive) return;
        setRoles(list);
        setRolesError('');
        setRolesLoading(false);
      })
      .catch((err) => {
        if (!alive) return;
        setRolesError(apiErrorMessage(err, 'Could not load roles.'));
        setRolesLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [canView, rolesTick]);

  const reloadRoles = useCallback(() => setRolesTick((t) => t + 1), []);
  const setDirty = useCallback((d) => {
    dirtyRef.current = d;
  }, []);

  const tabs = useMemo(
    () =>
      [
        { key: 'roles', label: 'Roles', icon: ShieldCheck },
        { key: 'matrix', label: 'Permission matrix', icon: Grid3x3 },
        canViewUsers && { key: 'users', label: 'Users & access', icon: Users },
        { key: 'audit', label: 'Audit log', icon: History },
      ].filter(Boolean),
    [canViewUsers]
  );

  const requested = params.get('tab');
  const tab = tabs.some((t) => t.key === requested) ? requested : 'roles';
  const editing = tab === 'roles' ? params.get('role') : null;
  const selectedUser = tab === 'users' ? params.get('user') : null;
  const roleFilter = tab === 'users' ? params.get('filter_role') : null;

  const navigate = useCallback(
    async (next, { replace = false, force = false } = {}) => {
      if (!force && dirtyRef.current) {
        const ok = await confirmDialog({
          title: 'Leave without saving?',
          message: 'You have unsaved changes. They will be lost.',
          confirmText: 'Discard changes',
          cancelText: 'Stay',
          danger: true,
        });
        if (!ok) return false;
        dirtyRef.current = false;
      }
      const sp = new URLSearchParams();
      Object.entries(next).forEach(([k, v]) => {
        if (v !== null && v !== undefined && v !== '') sp.set(k, String(v));
      });
      setParams(sp, { replace });
      return true;
    },
    [setParams]
  );

  const selectTab = (key) => {
    if (key === tab && !editing) return;
    navigate({ tab: key });
  };

  const onTabKeyDown = (e) => {
    const i = tabs.findIndex((t) => t.key === tab);
    let nextIndex = null;
    if (e.key === 'ArrowRight') nextIndex = (i + 1) % tabs.length;
    if (e.key === 'ArrowLeft') nextIndex = (i - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') nextIndex = 0;
    if (e.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const key = tabs[nextIndex].key;
    navigate({ tab: key }).then((ok) => {
      if (ok) tabRefs.current[key]?.focus();
    });
  };

  if (!canView) {
    return (
      <div className="page-container">
        <div className="glass-card" style={{ padding: 32, maxWidth: 560 }}>
          <Banner tone="warning" icon={Lock} title="You don't have access to roles & permissions">
            Ask an administrator for the “View roles &amp; permissions” permission.
          </Banner>
          <Link to="/settings" className="btn-secondary" style={{ marginTop: 16, display: 'inline-flex' }}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to settings
          </Link>
        </div>
      </div>
    );
  }

  const index = catalog.index;
  const panelId = `rbac-panel-${tab}`;

  return (
    <div className="page-container rbac-page">
      <div className="page-header-responsive">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/settings" className="icon-btn" aria-label="Back to settings">
            <ArrowLeft size={20} aria-hidden="true" />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h1 className="rbac-page-title">Roles &amp; Permissions</h1>
            <p className="rbac-muted" style={{ margin: 0 }}>
              Decide what each role can see and do, which leads they can reach, and fine-tune access per user.
            </p>
          </div>
        </div>
      </div>

      <div role="tablist" aria-label="Roles and permissions sections" className="rbac-tabs" onKeyDown={onTabKeyDown}>
        {tabs.map((t) => {
          const Icon = t.icon;
          const selected = t.key === tab;
          return (
            <button
              key={t.key}
              ref={(el) => {
                tabRefs.current[t.key] = el;
              }}
              type="button"
              role="tab"
              id={`rbac-tab-${t.key}`}
              aria-selected={selected}
              aria-controls={`rbac-panel-${t.key}`}
              tabIndex={selected ? 0 : -1}
              className={`rbac-tab ${selected ? 'is-active' : ''}`}
              onClick={() => selectTab(t.key)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={panelId} aria-labelledby={`rbac-tab-${tab}`} className="rbac-tabpanel">
        {catalog.error && (
          <Banner tone="danger" icon={AlertTriangle} title="Couldn't load the permission catalogue" role="alert">
            {apiErrorMessage(catalog.error, 'Please try again.')}{' '}
            <button type="button" className="btn-text" onClick={catalog.reload}>
              Try again
            </button>
          </Banner>
        )}
        {rolesError && (
          <Banner tone="danger" icon={AlertTriangle} title="Couldn't load roles" role="alert">
            {rolesError}{' '}
            <button type="button" className="btn-text" onClick={reloadRoles}>
              Try again
            </button>
          </Banner>
        )}

        {!index && !catalog.error && (
          <div className="glass-card skeleton" style={{ height: 240 }} aria-label="Loading" />
        )}

        {index && tab === 'roles' && !editing && (
          <RolesList
            roles={roles}
            index={index}
            loading={rolesLoading}
            canManage={canManage}
            onNew={() => navigate({ tab: 'roles', role: 'new' })}
            onEdit={(role) => navigate({ tab: 'roles', role: role.id })}
            onChanged={reloadRoles}
            onShowUsers={canViewUsers ? (role) => navigate({ tab: 'users', filter_role: role.id }) : undefined}
          />
        )}

        {index && tab === 'roles' && editing && (
          <RoleEditor
            key={editing}
            roleId={editing === 'new' ? 'new' : editing}
            index={index}
            canManage={canManage}
            refreshUser={refreshUser}
            onDirtyChange={setDirty}
            onBack={() => navigate({ tab: 'roles' }, { force: true })}
            onSaved={(saved, isNew) => {
              reloadRoles();
              if (isNew) navigate({ tab: 'roles', role: saved.id }, { replace: true, force: true });
            }}
            onShowUsers={canViewUsers ? (role) => navigate({ tab: 'users', filter_role: role.id }) : undefined}
          />
        )}

        {index && tab === 'matrix' && (
          <PermissionMatrix
            index={index}
            canManage={canManage}
            onChanged={reloadRoles}
            onDirtyChange={setDirty}
            refreshUser={refreshUser}
          />
        )}

        {index && tab === 'users' && (
          <UsersAccess
            index={index}
            roles={roles}
            canManage={canManage}
            canEditUsers={canEditUsers}
            currentUser={user}
            selectedUserId={selectedUser}
            onSelectUser={(id) =>
              navigate({ tab: 'users', filter_role: roleFilter, user: id }, { force: true })
            }
            roleFilter={roleFilter}
            onRoleFilterChange={(id) => navigate({ tab: 'users', filter_role: id }, { replace: true, force: true })}
            onChanged={reloadRoles}
            refreshUser={refreshUser}
          />
        )}

        {index && tab === 'audit' && <AuditLog index={index} roles={roles} canViewUsers={canViewUsers} />}
      </div>
    </div>
  );
};

export default RolesPermissions;
