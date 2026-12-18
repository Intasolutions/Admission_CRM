import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { AlertTriangle, ExternalLink, Info, KeyRound } from 'lucide-react';
import Dialog from './ui/Dialog';
import { useAuth } from '../context/AuthContext';
import { apiErrorMessage } from '../api/errors';
import rbacApi from '../api/rbac';
import { loadCatalogIndex } from '../features/rbac/useRbacCatalog';
import { Banner, RoleTag, Switch } from '../features/rbac/RbacControls';
import { roleIdOf, scopeLabel } from '../features/rbac/catalog';
import PipelineAccess from '../features/rbac/PipelineAccess';
import { pipelineNames, samePipelines, usePipelineChoices } from '../features/rbac/pipelineChoices';

const EDIT_FIELDS = ['username', 'email', 'first_name', 'last_name'];

const UserForm = ({ onClose, onRefresh, editingUser, rolesProp }) => {
  const { user: me, can, refreshUser } = useAuth();
  const isEdit = !!editingUser;
  const isSelf = isEdit && me && editingUser.id === me.id;
  const canCreate = can('users.create');
  const canEditUser = can('users.edit');
  const canManageRoles = can('roles.manage');
  const canViewRoles = can('roles.view');
  const canEditFields = isEdit ? canEditUser : canCreate;
  const canSetRole = canManageRoles && !isSelf && !editingUser?.is_superuser;
  const canSetActive = canEditUser && !isSelf;

  const [fetchedRoles, setRoles] = useState(null);
  const [index, setIndex] = useState(null);
  const [form, setForm] = useState(() => ({
    username: editingUser?.username || '',
    email: editingUser?.email || '',
    first_name: editingUser?.first_name || '',
    last_name: editingUser?.last_name || '',
    password: '',
    role_id: editingUser ? roleIdOf(editingUser, rolesProp || []) ?? '' : '',
    is_active: editingUser ? editingUser.is_active !== false : true,
    pipeline_ids: editingUser?.pipeline_ids || [],
  }));
  const pipelineChoices = usePipelineChoices();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    if (!rolesProp && canViewRoles) {
      rbacApi
        .listRoles()
        .then((list) => {
          if (alive) setRoles(list);
        })
        .catch(() => {
          if (alive) setRoles([]);
        });
    }
    if (canViewRoles) {
      loadCatalogIndex()
        .then((idx) => {
          if (alive) setIndex(idx);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [rolesProp, canViewRoles]);

  const roles = rolesProp || fetchedRoles;
  const roleList = useMemo(() => roles || [], [roles]);

  // Resolve the role id once roles arrive (role key fallback), and pick a default for new users
  const effectiveRoleId = useMemo(() => {
    if (form.role_id !== '' && form.role_id !== null) return form.role_id;
    if (isEdit) return roleIdOf(editingUser, roleList) ?? '';
    const preferred = roleList.find((r) => r.key === 'agent') || roleList.find((r) => !r.is_locked);
    return preferred ? preferred.id : '';
  }, [form.role_id, isEdit, editingUser, roleList]);

  const selectedRole = roleList.find((r) => String(r.id) === String(effectiveRoleId)) || null;
  const originalRoleId = isEdit ? roleIdOf(editingUser, roleList) : null;
  const overrides = editingUser?.permission_overrides;
  const overrideCount = (overrides?.grant?.length || 0) + (overrides?.revoke?.length || 0);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError('');
    const body = {};
    if (canEditFields) {
      EDIT_FIELDS.forEach((k) => {
        const v = form[k].trim();
        if (!isEdit || v !== (editingUser[k] || '')) body[k] = v;
      });
      if (form.password) body.password = form.password;
    }
    if (canSetActive && (!isEdit || form.is_active !== (editingUser.is_active !== false))) {
      body.is_active = form.is_active;
    }
    if (canSetRole && effectiveRoleId !== '' && (!isEdit || String(effectiveRoleId) !== String(originalRoleId))) {
      body.role_id = Number(effectiveRoleId);
    }
    if (canSetRole && (isEdit ? !samePipelines(form.pipeline_ids, editingUser.pipeline_ids) : form.pipeline_ids.length > 0)) {
      body.pipeline_ids = form.pipeline_ids;
    }
    if (isEdit && Object.keys(body).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      if (isEdit) {
        await rbacApi.updateUser(editingUser.id, body);
        toast.success('User updated');
        if (isSelf) refreshUser?.();
      } else {
        await rbacApi.createUser(body);
        toast.success('User created');
      }
      onRefresh?.();
      onClose();
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not save this user.'));
      setSaving(false);
    }
  };

  const handleClose = () => {
    if (!saving) onClose();
  };

  const accessHref = isEdit ? `/settings/roles?tab=users&user=${editingUser.id}` : null;
  const canOpenAccess = isEdit && canViewRoles && can('users.view');

  return (
    <Dialog
      open
      onClose={handleClose}
      title={isEdit ? `Edit ${editingUser.username}` : 'Add a user'}
      maxWidth={640}
      footer={
        <>
          <button type="button" onClick={handleClose} disabled={saving} className="btn-secondary">
            Cancel
          </button>
          <button type="submit" form="user-modal-form" disabled={saving} aria-busy={saving} className="btn-primary">
            {saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create user'}
          </button>
        </>
      }
    >
      <form id="user-modal-form" onSubmit={handleSubmit} noValidate={false}>
        {error && (
          <Banner tone="danger" icon={AlertTriangle} title="Not saved" role="alert">
            {error}
          </Banner>
        )}
        {isSelf && (
          <Banner tone="info" icon={Info}>
            You're editing your own account. Your role, access and active status can only be changed by another
            administrator.
          </Banner>
        )}
        <fieldset disabled={saving} className="rbac-form-fieldset">
          <legend className="rbac-form-legend">Profile</legend>
          <div className="rbac-form-grid">
            <div className="rbac-field">
              <label className="ui-label" htmlFor="um-first">First name</label>
              <input id="um-first" className="glass-input" autoComplete="given-name" value={form.first_name} readOnly={!canEditFields} onChange={(e) => set('first_name', e.target.value)} />
            </div>
            <div className="rbac-field">
              <label className="ui-label" htmlFor="um-last">Last name</label>
              <input id="um-last" className="glass-input" autoComplete="family-name" value={form.last_name} readOnly={!canEditFields} onChange={(e) => set('last_name', e.target.value)} />
            </div>
            <div className="rbac-field">
              <label className="ui-label" htmlFor="um-username">Username</label>
              <input id="um-username" required className="glass-input" autoComplete="username" value={form.username} readOnly={!canEditFields} onChange={(e) => set('username', e.target.value)} />
            </div>
            <div className="rbac-field">
              <label className="ui-label" htmlFor="um-email">Email</label>
              <input id="um-email" required type="email" className="glass-input" autoComplete="email" value={form.email} readOnly={!canEditFields} onChange={(e) => set('email', e.target.value)} />
            </div>
            {canEditFields && (
              <div className="rbac-field">
                <label className="ui-label" htmlFor="um-password">{isEdit ? 'New password' : 'Password'}</label>
                <input
                  id="um-password"
                  type="password"
                  required={!isEdit}
                  className="glass-input"
                  autoComplete="new-password"
                  placeholder={isEdit ? 'Leave blank to keep current' : ''}
                  value={form.password}
                  onChange={(e) => set('password', e.target.value)}
                />
              </div>
            )}
          </div>
        </fieldset>

        <fieldset disabled={saving} className="rbac-form-fieldset">
          <legend className="rbac-form-legend">Access</legend>
          <div className="rbac-form-grid">
            <div className="rbac-field">
              {canSetRole ? (
                <>
                  <label className="ui-label" htmlFor="um-role">Role</label>
                  <select id="um-role" className="glass-input" value={effectiveRoleId} onChange={(e) => set('role_id', e.target.value)} disabled={!roles}>
                    {!roles && <option value="">Loading roles…</option>}
                    {roles && effectiveRoleId === '' && <option value="">Select a role…</option>}
                    {roleList.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <>
                  <span className="ui-label">Role</span>
                  <div className="rbac-static-value">
                    {isEdit ? (
                      <RoleTag name={editingUser.role_name || selectedRole?.name} color={editingUser.role_color || selectedRole?.color} />
                    ) : (
                      <span className="rbac-muted">Default role (an administrator can change it)</span>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="rbac-field">
              <span className="ui-label" id="um-active-label">Account status</span>
              <div className="rbac-static-value" style={{ gap: 10 }}>
                {canSetActive ? (
                  <>
                    <Switch checked={form.is_active} onChange={(v) => set('is_active', v)} describedBy="um-active-label" label="Account active" />
                    <span>{form.is_active ? 'Active — can sign in' : 'Inactive — cannot sign in'}</span>
                  </>
                ) : (
                  <span className={`badge ${form.is_active ? 'badge-emerald' : 'badge-rose'}`}>{form.is_active ? 'Active' : 'Inactive'}</span>
                )}
              </div>
            </div>
          </div>

          {selectedRole && (
            <div className="rbac-access-summary">
              <RoleTag name={selectedRole.name} color={selectedRole.color} locked={selectedRole.is_locked} />
              <span>
                {index ? scopeLabel(index, selectedRole.lead_scope) : selectedRole.lead_scope} ·{' '}
                {selectedRole.is_locked ? 'all' : (selectedRole.permissions || []).length}
                {index ? ` of ${index.total}` : ''} permissions
              </span>
              {selectedRole.description && <span className="rbac-muted">{selectedRole.description}</span>}
              {isEdit && overrideCount > 0 && (
                <span className="rbac-muted">
                  Plus {overrideCount} personal override{overrideCount === 1 ? '' : 's'}.
                </span>
              )}
            </div>
          )}
          {canSetRole && (
            <>
              <PipelineAccess
                value={form.pipeline_ids}
                onChange={(v) => set('pipeline_ids', v)}
                choices={pipelineChoices}
                legend="Pipelines (only for this person)"
                hint="Leave empty to follow their role. Tick pipelines to limit this person to just those."
                idPrefix="user-pipeline"
              />
              {form.pipeline_ids.length === 0 && selectedRole?.pipeline_ids?.length > 0 && (
                <p className="rbac-muted">From their role: {pipelineNames(selectedRole.pipeline_ids, pipelineChoices)}.</p>
              )}
            </>
          )}
          {isEdit && String(effectiveRoleId) !== String(originalRoleId ?? '') && selectedRole && (
            <p className="rbac-muted" role="status">
              Saving changes this user's access to the {selectedRole.name} role.
            </p>
          )}
          {canOpenAccess && (
            <Link to={accessHref} className="btn-text rbac-access-link" onClick={onClose}>
              <KeyRound size={16} aria-hidden="true" /> {canManageRoles && !isSelf ? 'Manage access and exceptions' : 'See what they can do'}
              <ExternalLink size={14} aria-hidden="true" />
            </Link>
          )}
        </fieldset>
      </form>
    </Dialog>
  );
};

/** Create / edit a user. Roles come from the API (pass `roles` to skip the fetch). */
const UserModal = ({ isOpen, onClose, onRefresh, editingUser = null, roles = null }) => {
  if (!isOpen) return null;
  return (
    <UserForm
      key={editingUser ? editingUser.id : 'new'}
      onClose={onClose}
      onRefresh={onRefresh}
      editingUser={editingUser}
      rolesProp={roles}
    />
  );
};

export default UserModal;
