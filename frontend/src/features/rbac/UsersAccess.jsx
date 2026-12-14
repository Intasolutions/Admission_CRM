import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, Info, KeyRound, Search } from 'lucide-react';
import { confirmDialog } from '../../components/ui/confirm';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import UserAccessDrawer from './UserAccessDrawer';
import { Banner, RoleTag, Switch } from './RbacControls';
import { displayName, roleIdOf, scopeLabel } from './catalog';

const UsersAccess = ({
  index,
  roles,
  canManage,
  canEditUsers,
  currentUser,
  selectedUserId,
  onSelectUser,
  roleFilter,
  onRoleFilterChange,
  onChanged,
  refreshUser,
}) => {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [busyId, setBusyId] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    rbacApi
      .listUsers()
      .then((list) => {
        if (alive) {
          setUsers(list);
          setError('');
        }
      })
      .catch((err) => {
        if (alive) setError(apiErrorMessage(err, 'Could not load users.'));
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  const rolesById = useMemo(() => new Map(roles.map((r) => [String(r.id), r])), [roles]);

  const filtered = useMemo(() => {
    if (!users) return [];
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter && String(roleIdOf(u, roles)) !== String(roleFilter)) return false;
      if (status === 'active' && u.is_active === false) return false;
      if (status === 'inactive' && u.is_active !== false) return false;
      if (!q) return true;
      return `${displayName(u)} ${u.username} ${u.email || ''}`.toLowerCase().includes(q);
    });
  }, [users, query, roleFilter, status, roles]);

  const replaceUser = (updated) => {
    setUsers((list) => list.map((u) => (u.id === updated.id ? { ...u, ...updated } : u)));
  };

  const changeRole = async (u, newRoleId) => {
    const from = rolesById.get(String(roleIdOf(u, roles)));
    const to = rolesById.get(String(newRoleId));
    if (!to) return;
    const ok = await confirmDialog({
      title: `Change ${displayName(u)}'s role?`,
      message: `${from ? `From ${from.name} ` : ''}to ${to.name}. Their access changes immediately to ${to.name}'s permissions (${scopeLabel(index, to.lead_scope)}); personal overrides are kept.`,
      confirmText: 'Change role',
    });
    if (!ok) return;
    setBusyId(u.id);
    try {
      const updated = await rbacApi.updateUser(u.id, { role_id: to.id });
      replaceUser({ role_name: to.name, role_color: to.color, role_id: to.id, role: to.key, ...updated });
      toast.success(`${displayName(u)} is now ${to.name}.`);
      onChanged?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not change the role.'));
    } finally {
      setBusyId(null);
    }
  };

  const setActive = async (u, active) => {
    if (!active) {
      const ok = await confirmDialog({
        title: `Deactivate ${displayName(u)}?`,
        message: "They won't be able to sign in until reactivated. Their leads and history are kept.",
        confirmText: 'Deactivate',
        danger: true,
      });
      if (!ok) return;
    }
    setBusyId(u.id);
    try {
      const updated = await rbacApi.updateUser(u.id, { is_active: active });
      replaceUser({ is_active: active, ...updated });
      toast.success(`${displayName(u)} ${active ? 'activated' : 'deactivated'}.`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not update this user.'));
    } finally {
      setBusyId(null);
    }
  };

  const selected = users?.find((u) => String(u.id) === String(selectedUserId)) || null;

  return (
    <div>
      <div className="rbac-filterbar">
        <div className="rbac-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="glass-input"
            placeholder="Search name, username or email…"
            aria-label="Search users"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="rbac-inline-select">
          <span className="sr-only">Filter by role</span>
          <select className="glass-input" value={roleFilter || ''} onChange={(e) => onRoleFilterChange(e.target.value || null)}>
            <option value="">All roles</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="rbac-inline-select">
          <span className="sr-only">Filter by status</span>
          <select className="glass-input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="all">Any status</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </label>
      </div>

      {(canManage || canEditUsers) && (
        <p className="rbac-muted rbac-note">
          <Info size={14} aria-hidden="true" /> You can't change your own role, exceptions or status — this prevents
          locking yourself out.
        </p>
      )}

      {error && (
        <Banner tone="danger" icon={AlertTriangle} title="Couldn't load users" role="alert">
          {error}{' '}
          <button type="button" className="btn-text" onClick={() => setTick((t) => t + 1)}>
            Try again
          </button>
        </Banner>
      )}

      {!users && !error && <div className="glass-card skeleton" style={{ height: 280 }} aria-label="Loading users" />}

      {users && (
        <>
          <p className="rbac-muted" aria-live="polite" style={{ margin: '0 0 8px' }}>
            {filtered.length} of {users.length} users
          </p>
          <div className="table-container glass-card rbac-users-table">
            <table className="data-table">
              <caption className="sr-only">Users and their access</caption>
              <thead>
                <tr>
                  <th scope="col">User</th>
                  <th scope="col">Role</th>
                  <th scope="col" className="mobile-hide">Lead access</th>
                  <th scope="col">Exceptions</th>
                  <th scope="col">Active</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={6} className="rbac-empty">
                      No users match these filters.
                    </td>
                  </tr>
                )}
                {filtered.map((u) => {
                  const isSelf = currentUser && u.id === currentUser.id;
                  const rid = roleIdOf(u, roles);
                  const role = rolesById.get(String(rid));
                  const grants = u.permission_overrides?.grant?.length || 0;
                  const revokes = u.permission_overrides?.revoke?.length || 0;
                  const busy = busyId === u.id;
                  return (
                    <tr key={u.id} className={u.is_active === false ? 'rbac-row-inactive' : ''}>
                      <td>
                        <div className="rbac-user-cell">
                          <span className="rbac-avatar" aria-hidden="true" style={{ background: u.role_color || role?.color }}>
                            {(displayName(u)[0] || '?').toUpperCase()}
                          </span>
                          <span style={{ minWidth: 0 }}>
                            <span className="rbac-user-name">
                              {displayName(u)} {isSelf && <span className="badge badge-indigo">You</span>}
                            </span>
                            <span className="rbac-muted rbac-ellipsis">@{u.username}{u.email ? ` · ${u.email}` : ''}</span>
                          </span>
                        </div>
                      </td>
                      <td>
                        {canManage && !isSelf && !u.is_superuser ? (
                          <select
                            className="glass-input rbac-role-select"
                            value={rid ?? ''}
                            disabled={busy}
                            aria-label={`Role for ${displayName(u)}`}
                            onChange={(e) => changeRole(u, e.target.value)}
                          >
                            {rid == null && <option value="">No role</option>}
                            {roles.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <RoleTag name={u.role_name || role?.name} color={u.role_color || role?.color} />
                        )}
                      </td>
                      <td className="mobile-hide">{scopeLabel(index, u.lead_scope || role?.lead_scope)}</td>
                      <td>
                        {grants + revokes === 0 ? (
                          <span className="rbac-muted">None</span>
                        ) : (
                          <span className="rbac-override-count" aria-label={`${grants} extra allowed, ${revokes} blocked`}>
                            {grants > 0 && <span className="rbac-text-success">+{grants}</span>}
                            {revokes > 0 && <span className="rbac-text-danger">−{revokes}</span>}
                          </span>
                        )}
                      </td>
                      <td>
                        {canEditUsers && !isSelf ? (
                          <Switch
                            checked={u.is_active !== false}
                            disabled={busy}
                            onChange={(next) => setActive(u, next)}
                            label={`${displayName(u)} active`}
                            size="sm"
                          />
                        ) : (
                          <span className={`badge ${u.is_active === false ? 'badge-rose' : 'badge-emerald'}`}>
                            {u.is_active === false ? 'Inactive' : 'Active'}
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" className="btn-secondary rbac-compact-btn" onClick={() => onSelectUser(u.id)}>
                          <KeyRound size={15} aria-hidden="true" />
                          <span>Access</span>
                          <span className="sr-only"> details for {displayName(u)}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {selected && (
        <UserAccessDrawer
          key={selected.id}
          user={selected}
          index={index}
          roles={roles}
          canManage={canManage}
          isSelf={!!currentUser && selected.id === currentUser.id}
          onClose={() => onSelectUser(null)}
          onSaved={(updated) => {
            replaceUser(updated);
            if (currentUser && updated?.id === currentUser.id) refreshUser?.();
          }}
        />
      )}
    </div>
  );
};

export default UsersAccess;
