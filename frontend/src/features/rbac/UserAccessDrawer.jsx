import React, { useCallback, useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, Info, RotateCcw, Save } from 'lucide-react';
import Drawer from './Drawer';
import PermissionTree from './PermissionTree';
import { Banner, RoleTag } from './RbacControls';
import { confirmDialog } from '../../components/ui/confirm';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import { displayName, effectiveFrom, isDanger, labelOf, scopeLabel } from './catalog';

const toSets = (o) => ({ grant: new Set(o?.grant || []), revoke: new Set(o?.revoke || []) });
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

const VIEWS = [
  ['all', 'All'],
  ['effective', 'Allowed'],
  ['overrides', 'Exceptions only'],
  ['missing', 'Not allowed'],
];

const UserAccessDrawer = ({ user, index, roles, canManage, isSelf, onClose, onSaved }) => {
  const [eff, setEff] = useState(null);
  const [error, setError] = useState('');
  const [baseline, setBaseline] = useState(null);
  const [overrides, setOverrides] = useState(null);
  const [view, setView] = useState('all');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    rbacApi
      .effectivePermissions(user.id)
      .then((data) => {
        if (!alive) return;
        setEff(data);
        const o = toSets(user.permission_overrides || { grant: data.granted, revoke: data.revoked });
        setBaseline(o);
        setOverrides(o);
      })
      .catch((err) => {
        if (alive) setError(apiErrorMessage(err, 'Could not load what this person can do.'));
      });
    return () => {
      alive = false;
    };
  }, [user.id, user.permission_overrides, tick]);

  const roleCodes = useMemo(() => {
    if (!eff) return new Set();
    const role = roles.find((r) => r.id === eff.role?.id);
    if (role?.is_locked) return new Set(index.allCodes);
    return new Set(eff.from_role || role?.permissions || []);
  }, [eff, roles, index]);

  const editable = canManage && !isSelf && !user.is_superuser;
  const dirty = !!(baseline && overrides) && (!sameSet(baseline.grant, overrides.grant) || !sameSet(baseline.revoke, overrides.revoke));
  const changeCount = dirty
    ? [...new Set([...baseline.grant, ...overrides.grant, ...baseline.revoke, ...overrides.revoke])].filter(
        (c) => baseline.grant.has(c) !== overrides.grant.has(c) || baseline.revoke.has(c) !== overrides.revoke.has(c)
      ).length
    : 0;

  const effective = overrides ? effectiveFrom(roleCodes, overrides.grant, overrides.revoke) : new Set();

  const rowFilter = useCallback(
    (code, { effective: on, source }) => {
      if (view === 'effective') return on;
      if (view === 'missing') return !on;
      if (view === 'overrides') return source === 'granted' || source === 'revoked';
      return true;
    },
    [view]
  );

  const requestClose = async () => {
    if (dirty) {
      const ok = await confirmDialog({
        title: 'Discard your changes?',
        message: `${changeCount} unsaved change${changeCount === 1 ? '' : 's'} for ${displayName(user)} will be lost.`,
        confirmText: 'Discard',
        cancelText: 'Keep editing',
        danger: true,
      });
      if (!ok) return;
    }
    onClose();
  };

  const save = async () => {
    const newGrants = [...overrides.grant].filter((c) => !baseline.grant.has(c));
    const dangerGrants = newGrants.filter((c) => isDanger(index, c));
    if (dangerGrants.length) {
      const ok = await confirmDialog({
        title: 'Allow sensitive actions?',
        message: `${displayName(user)} will be able to: ${dangerGrants.map((c) => labelOf(index, c)).join(', ')}.`,
        confirmText: 'Allow and save',
        danger: true,
      });
      if (!ok) return;
    }
    setSaving(true);
    setSaveError('');
    try {
      const updated = await rbacApi.updateUser(user.id, {
        permission_overrides: { grant: [...overrides.grant], revoke: [...overrides.revoke] },
      });
      toast.success(`Saved exceptions for ${displayName(user)}.`);
      onSaved?.(updated);
      setTick((t) => t + 1);
    } catch (err) {
      setSaveError(apiErrorMessage(err, 'Could not save the exceptions.'));
    } finally {
      setSaving(false);
    }
  };

  const clearAll = async () => {
    const ok = await confirmDialog({
      title: 'Remove all exceptions?',
      message: `${displayName(user)} will be able to do exactly what their role allows.`,
      confirmText: 'Remove exceptions',
    });
    if (ok) setOverrides({ grant: new Set(), revoke: new Set() });
  };

  const grantedCount = overrides ? [...overrides.grant].filter((c) => !roleCodes.has(c) && !overrides.revoke.has(c)).length : 0;
  const revokedCount = overrides ? [...overrides.revoke].filter((c) => roleCodes.has(c)).length : 0;

  return (
    <Drawer
      open
      onClose={requestClose}
      width={720}
      title={`Access for ${displayName(user)}`}
      subtitle={
        <span className="rbac-drawer-meta">
          <RoleTag name={user.role_name || eff?.role?.name} color={user.role_color} />
          <span>· {scopeLabel(index, eff?.lead_scope || user.lead_scope)}</span>
          {user.is_active === false && <span className="badge badge-rose">Inactive</span>}
        </span>
      }
      footer={
        editable && overrides ? (
          <>
            <span className={`rbac-unsaved ${dirty ? 'is-dirty' : ''}`} aria-live="polite">
              {dirty ? `${changeCount} unsaved change${changeCount === 1 ? '' : 's'}` : 'No unsaved changes'}
            </span>
            {dirty && (
              <button type="button" className="btn-secondary" onClick={() => setOverrides(baseline)} disabled={saving}>
                <RotateCcw size={16} aria-hidden="true" /> Discard
              </button>
            )}
            <button type="button" className="btn-primary" onClick={save} disabled={!dirty || saving}>
              <Save size={16} aria-hidden="true" /> {saving ? 'Saving…' : 'Save exceptions'}
            </button>
          </>
        ) : null
      }
    >
      {error && (
        <Banner tone="danger" icon={AlertTriangle} title="Couldn't load access" role="alert">
          {error}
        </Banner>
      )}
      {saveError && (
        <Banner tone="danger" icon={AlertTriangle} title="Not saved" role="alert">
          {saveError}
        </Banner>
      )}
      {isSelf && (
        <Banner tone="info" icon={Info} title="This is your account">
          You can't change your own role, exceptions or active status — this prevents locking yourself out. Ask another
          administrator.
        </Banner>
      )}
      {user.is_superuser && !isSelf && (
        <Banner tone="info" icon={Info} title="Superuser">
          Superusers can always do everything, whatever their role or exceptions.
        </Banner>
      )}
      {!canManage && !isSelf && (
        <p className="rbac-muted">Only people who can “Manage roles and access” can change exceptions.</p>
      )}

      {!eff && !error && <div className="skeleton" style={{ height: 240, borderRadius: 12 }} aria-label="Loading" />}

      {eff && overrides && (
        <>
          <dl className="rbac-summary">
            <div>
              <dt>Can do</dt>
              <dd>
                {effective.size}
                <span className="rbac-muted">/{index.total}</span>
              </dd>
            </div>
            <div>
              <dt>From role</dt>
              <dd>{roleCodes.size}</dd>
            </div>
            <div>
              <dt>Extra allowed</dt>
              <dd className="rbac-text-success">+{grantedCount}</dd>
            </div>
            <div>
              <dt>Blocked</dt>
              <dd className="rbac-text-danger">−{revokedCount}</dd>
            </div>
          </dl>

          <div className="rbac-viewbar">
            <div role="radiogroup" aria-label="Show permissions" className="rbac-segmented rbac-segmented--bar">
              {VIEWS.map(([key, text]) => (
                <label key={key} className={`rbac-seg ${view === key ? 'is-selected' : ''}`}>
                  <input type="radio" name="rbac-user-view" value={key} checked={view === key} onChange={() => setView(key)} />
                  <span>{text}</span>
                </label>
              ))}
            </div>
            {editable && (overrides.grant.size > 0 || overrides.revoke.size > 0) && (
              <button type="button" className="btn-text" onClick={clearAll}>
                Reset to role defaults
              </button>
            )}
          </div>

          <PermissionTree
            index={index}
            mode="override"
            roleCodes={roleCodes}
            overrides={overrides}
            onChange={setOverrides}
            readOnly={!editable}
            rowFilter={view === 'all' ? undefined : rowFilter}
          />
        </>
      )}
    </Drawer>
  );
};

export default UserAccessDrawer;
