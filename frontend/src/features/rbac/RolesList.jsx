import React, { useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Copy, Eye, Pencil, Plus, Search, Trash2, Users, AlertTriangle } from 'lucide-react';
import Dialog from '../../components/ui/Dialog';
import { confirmDialog, promptDialog } from '../../components/ui/confirm';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import { ColorDot, LockedBadge, SystemBadge } from './RbacControls';
import { isDanger, scopeLabel } from './catalog';

const DeleteRoleDialog = ({ role, roles, onClose, onDeleted }) => {
  const others = roles.filter((r) => r.id !== role.id);
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!target) {
      setError('Choose the role these users will move to.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await rbacApi.deleteRole(role.id, target);
      const moved = others.find((r) => String(r.id) === String(target));
      toast.success(`Deleted “${role.name}”. ${role.user_count} user(s) moved to ${moved?.name || 'the new role'}.`);
      onDeleted();
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not delete this role.'));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={busy ? () => {} : onClose}
      title={`Delete “${role.name}”?`}
      maxWidth={480}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn-danger" onClick={submit} disabled={busy}>
            {busy ? 'Deleting…' : 'Move users & delete'}
          </button>
        </>
      }
    >
      <p className="ui-dialog-message">
        {role.user_count} user{role.user_count === 1 ? ' is' : 's are'} assigned to this role. Choose the role they
        should move to before it is deleted. This can't be undone.
      </p>
      <label className="ui-label" htmlFor="rbac-reassign">
        Move users to
      </label>
      <select
        id="rbac-reassign"
        className="glass-input"
        value={target}
        data-autofocus
        aria-invalid={!!error}
        aria-describedby={error ? 'rbac-reassign-err' : undefined}
        onChange={(e) => {
          setTarget(e.target.value);
          setError('');
        }}
      >
        <option value="">Select a role…</option>
        {others.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} ({scopeLabelText(r.lead_scope)})
          </option>
        ))}
      </select>
      {error && (
        <p id="rbac-reassign-err" className="ui-field-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
};

const scopeLabelText = (key) => ({ all: 'all leads', team: 'team leads', own: 'own leads', none: 'no leads' }[key] || key);

const RolesList = ({ roles, index, loading, canManage, onEdit, onNew, onChanged, onShowUsers }) => {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('all');
  const [deleting, setDeleting] = useState(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return roles.filter((r) => {
      if (kind === 'system' && !r.is_system) return false;
      if (kind === 'custom' && r.is_system) return false;
      if (!q) return true;
      return `${r.name} ${r.key} ${r.description || ''}`.toLowerCase().includes(q);
    });
  }, [roles, query, kind]);

  const handleClone = async (role) => {
    const name = await promptDialog({
      title: `Duplicate “${role.name}”`,
      message: 'The new role starts with the same permissions and lead access. People are not copied.',
      label: 'New role name',
      defaultValue: `${role.name} (copy)`,
      required: true,
      confirmText: 'Duplicate role',
    });
    if (!name) return;
    try {
      const created = await rbacApi.cloneRole(role.id, name.trim());
      toast.success(`Created “${created.name}”.`);
      onChanged();
      onEdit(created);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not duplicate this role.'));
    }
  };

  const handleDelete = async (role) => {
    if (role.user_count > 0) {
      setDeleting(role);
      return;
    }
    const ok = await confirmDialog({
      title: `Delete “${role.name}”?`,
      message: 'No users have this role. It will be removed permanently.',
      confirmText: 'Delete role',
      danger: true,
    });
    if (!ok) return;
    try {
      await rbacApi.deleteRole(role.id);
      toast.success(`Deleted “${role.name}”.`);
      onChanged();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not delete this role.'));
    }
  };

  return (
    <div>
      <div className="rbac-filterbar">
        <div className="rbac-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="glass-input"
            placeholder="Search roles…"
            aria-label="Search roles"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="rbac-inline-select">
          <span className="sr-only">Filter roles</span>
          <select className="glass-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">All roles</option>
            <option value="system">Built-in roles</option>
            <option value="custom">Custom roles</option>
          </select>
        </label>
        {canManage && (
          <button type="button" className="btn-primary" onClick={onNew}>
            <Plus size={18} aria-hidden="true" /> New role
          </button>
        )}
      </div>

      <p className="rbac-muted" aria-live="polite" style={{ margin: '0 0 var(--space-3, 12px)' }}>
        {loading ? 'Loading roles…' : `${filtered.length} of ${roles.length} roles`}
      </p>

      {loading && roles.length === 0 ? (
        <div className="rbac-role-grid" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="glass-card skeleton" style={{ height: 190 }} />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="glass-card rbac-empty">No roles match your search.</div>
      ) : (
        <ul className="rbac-role-grid" role="list">
          {filtered.map((role) => {
            const permCount = role.is_locked ? index.total : (role.permissions || []).length;
            const dangerCount = role.is_locked
              ? index.allCodes.filter((c) => isDanger(index, c)).length
              : (role.permissions || []).filter((c) => isDanger(index, c)).length;
            const pct = index.total ? Math.round((permCount / index.total) * 100) : 0;
            const editable = canManage && !role.is_locked;
            return (
              <li key={role.id} className="glass-card rbac-role-card" style={{ '--role-color': role.color || 'var(--accent-primary)' }}>
                <div className="rbac-role-card-head">
                  <ColorDot color={role.color} size={12} />
                  <h3 className="rbac-role-name">{role.name}</h3>
                  <div className="rbac-role-badges">
                    {role.is_system && <SystemBadge />}
                    {role.is_locked && <LockedBadge />}
                  </div>
                </div>
                <p className="rbac-role-desc">{role.description || <span className="rbac-muted">No description</span>}</p>

                <dl className="rbac-role-stats">
                  <div>
                    <dt>Lead access</dt>
                    <dd>{scopeLabel(index, role.lead_scope)}</dd>
                  </div>
                  <div>
                    <dt>Users</dt>
                    <dd>
                      {onShowUsers && role.user_count > 0 ? (
                        <button type="button" className="rbac-link" onClick={() => onShowUsers(role)}>
                          {role.user_count}
                          <span className="sr-only"> users with {role.name}</span>
                        </button>
                      ) : (
                        role.user_count ?? 0
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Permissions</dt>
                    <dd>
                      {permCount} / {index.total}
                    </dd>
                  </div>
                </dl>
                <div
                  className="rbac-meter"
                  role="img"
                  aria-label={`${pct}% of all permissions`}
                >
                  <span style={{ width: `${pct}%` }} />
                </div>
                {dangerCount > 0 && (
                  <p className="rbac-danger-note">
                    <AlertTriangle size={13} aria-hidden="true" /> {dangerCount} sensitive permission{dangerCount === 1 ? '' : 's'}
                  </p>
                )}

                <div className="rbac-role-actions">
                  <button type="button" className="btn-secondary" onClick={() => onEdit(role)}>
                    {editable ? <Pencil size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    {editable ? 'Edit' : 'View'}
                    <span className="sr-only"> {role.name}</span>
                  </button>
                  {canManage && (
                    <button type="button" className="btn-text" onClick={() => handleClone(role)}>
                      <Copy size={16} aria-hidden="true" /> Duplicate<span className="sr-only"> {role.name}</span>
                    </button>
                  )}
                  {onShowUsers && (
                    <button type="button" className="btn-text" onClick={() => onShowUsers(role)}>
                      <Users size={16} aria-hidden="true" /> Users<span className="sr-only"> with {role.name}</span>
                    </button>
                  )}
                  {canManage && !role.is_system && (
                    <button
                      type="button"
                      className="icon-btn rbac-danger-btn"
                      onClick={() => handleDelete(role)}
                      aria-label={`Delete ${role.name}`}
                      title="Delete role"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {deleting && (
        <DeleteRoleDialog
          role={deleting}
          roles={roles}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            onChanged();
          }}
        />
      )}
    </div>
  );
};

export default RolesList;
