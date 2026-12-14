import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { ArrowLeft, Edit2, KeyRound, Plus, Search, Trash2 } from 'lucide-react';
import UserModal from '../components/UserModal';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';
import { apiErrorMessage } from '../api/errors';
import rbacApi from '../api/rbac';
import { RoleTag } from '../features/rbac/RbacControls';
import { displayName, roleIdOf } from '../features/rbac/catalog';

const UserManagement = () => {
  const { user: me, can } = useAuth();
  const canCreate = can('users.create');
  const canEdit = can('users.edit');
  const canDelete = can('users.delete');
  const canViewRoles = can('roles.view');
  const canManageRoles = can('roles.manage');

  const [users, setUsers] = useState([]);
  const [roles, setRoles] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tick, setTick] = useState(0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [status, setStatus] = useState('all');

  useEffect(() => {
    let alive = true;
    rbacApi
      .listUsers()
      .then((list) => {
        if (!alive) return;
        setUsers(list);
        setLoadError('');
      })
      .catch((err) => {
        if (alive) setLoadError(apiErrorMessage(err, 'Failed to load users.'));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [tick]);

  useEffect(() => {
    if (!canViewRoles) return undefined;
    let alive = true;
    rbacApi
      .listRoles()
      .then((list) => {
        if (alive) setRoles(list);
      })
      .catch(() => {
        if (alive) setRoles([]);
      });
    return () => {
      alive = false;
    };
  }, [canViewRoles, tick]);

  const refresh = () => setTick((t) => t + 1);

  // Role options for the filter: from roles/ when visible, otherwise from the users themselves
  const roleOptions = useMemo(() => {
    if (roles) return roles.map((r) => ({ id: String(r.id), name: r.name }));
    const seen = new Map();
    users.forEach((u) => {
      const id = roleIdOf(u, []);
      if (id != null && !seen.has(String(id))) seen.set(String(id), { id: String(id), name: u.role_name || `Role ${id}` });
    });
    return [...seen.values()];
  }, [roles, users]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter && String(roleIdOf(u, roles || [])) !== roleFilter) return false;
      if (status === 'active' && u.is_active === false) return false;
      if (status === 'inactive' && u.is_active !== false) return false;
      if (!q) return true;
      return `${displayName(u)} ${u.username} ${u.email || ''}`.toLowerCase().includes(q);
    });
  }, [users, query, roleFilter, status, roles]);

  const handleDelete = async (u) => {
    const ok = await confirmDialog({
      title: 'Delete user?',
      message: `Delete ${displayName(u)}? They lose access immediately. To keep their history, deactivate them instead.`,
      confirmText: 'Delete user',
      danger: true,
    });
    if (!ok) return;
    try {
      await rbacApi.deleteUser(u.id);
      toast.success('User deleted');
      refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete user'));
    }
  };

  const openEdit = (u) => {
    setEditingUser(u);
    setIsModalOpen(true);
  };

  const openNew = () => {
    setEditingUser(null);
    setIsModalOpen(true);
  };

  const canOpenEditor = canEdit || canManageRoles;

  return (
    <div className="page-container">
      <Link to="/settings" className="btn-text" style={{ marginBottom: 16, display: 'inline-flex' }}>
        <ArrowLeft size={18} aria-hidden="true" /> Back to Settings
      </Link>

      <header className="page-header-responsive" style={{ marginBottom: 24 }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-3xl, 28px)', marginBottom: 4 }}>Users</h1>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Manage who can sign in and which role they have.</p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canViewRoles && (
            <Link to="/settings/roles" className="btn-secondary">
              <KeyRound size={18} aria-hidden="true" /> Roles &amp; permissions
            </Link>
          )}
          {canCreate && (
            <button type="button" onClick={openNew} className="btn-primary">
              <Plus size={20} aria-hidden="true" /> Add user
            </button>
          )}
        </div>
      </header>

      <UserModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onRefresh={refresh}
        editingUser={editingUser}
        roles={roles}
      />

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
          <select className="glass-input" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="">All roles</option>
            {roleOptions.map((r) => (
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

      {loadError && (
        <p className="ui-field-error" role="alert">
          {loadError}{' '}
          <button type="button" className="btn-text" onClick={refresh}>
            Try again
          </button>
        </p>
      )}

      <p className="rbac-muted" aria-live="polite" style={{ margin: '0 0 8px' }}>
        {loading ? 'Loading users…' : `${filtered.length} of ${users.length} users`}
      </p>

      <div className="glass-card table-container" style={{ padding: 0 }}>
        <table className="data-table" style={{ minWidth: 640 }}>
          <caption className="sr-only">Users</caption>
          <thead>
            <tr>
              <th scope="col">User</th>
              <th scope="col" className="mobile-hide">Email</th>
              <th scope="col">Role</th>
              <th scope="col">Status</th>
              {(canOpenEditor || canDelete) && (
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: 40 }}>
                  Loading users…
                </td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: 40 }}>
                  {users.length === 0 ? 'No team members yet.' : 'No users match these filters.'}
                </td>
              </tr>
            ) : (
              filtered.map((u) => {
                const isSelf = me && u.id === me.id;
                const inactive = u.is_active === false;
                return (
                  <tr key={u.id} className={inactive ? 'rbac-row-inactive' : ''}>
                    <td>
                      <div className="rbac-user-cell">
                        <span className="rbac-avatar" aria-hidden="true" style={{ background: u.role_color || 'var(--accent-primary)' }}>
                          {(displayName(u)[0] || 'U').toUpperCase()}
                        </span>
                        <span style={{ minWidth: 0 }}>
                          <span className="rbac-user-name">
                            {displayName(u)} {isSelf && <span className="badge badge-indigo">You</span>}
                          </span>
                          <span className="rbac-muted rbac-ellipsis">@{u.username}</span>
                        </span>
                      </div>
                    </td>
                    <td className="mobile-hide" style={{ overflowWrap: 'anywhere' }}>
                      {u.email || '—'}
                    </td>
                    <td>
                      <RoleTag name={u.role_name || 'No role'} color={u.role_color} />
                      {(u.permission_overrides?.grant?.length > 0 || u.permission_overrides?.revoke?.length > 0) && (
                        <span className="rbac-muted" style={{ display: 'block', fontSize: 12 }}>
                          + custom overrides
                        </span>
                      )}
                    </td>
                    <td>
                      <span className={`badge ${inactive ? 'badge-rose' : 'badge-emerald'}`}>{inactive ? 'Inactive' : 'Active'}</span>
                    </td>
                    {(canOpenEditor || canDelete) && (
                      <td>
                        <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                          {canOpenEditor && (
                            <button type="button" className="icon-btn" onClick={() => openEdit(u)} title="Edit user" aria-label={`Edit ${displayName(u)}`}>
                              <Edit2 size={18} aria-hidden="true" />
                            </button>
                          )}
                          {canDelete && !isSelf && (
                            <button
                              type="button"
                              className="icon-btn rbac-danger-btn"
                              onClick={() => handleDelete(u)}
                              title="Delete user"
                              aria-label={`Delete ${displayName(u)}`}
                            >
                              <Trash2 size={18} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default UserManagement;
