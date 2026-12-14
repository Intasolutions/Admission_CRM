import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, Check, Lock, RotateCcw, Save, Search } from 'lucide-react';
import { confirmDialog } from '../../components/ui/confirm';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import { Banner, ColorDot } from './RbacControls';
import { activeDependents, isDanger, labelOf, requirementsOf } from './catalog';

const keyOf = (roleId, code) => `${roleId}|${code}`;

const normalise = (data) => {
  const grants = new Map();
  Object.entries(data?.grants || {}).forEach(([code, ids]) => grants.set(code, new Set(ids.map(String))));
  return { roles: data?.roles || [], grants };
};

const PermissionMatrix = ({ index, canManage, onChanged, onDirtyChange, refreshUser }) => {
  const [matrix, setMatrix] = useState(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(() => new Map());
  const [query, setQuery] = useState('');
  const [moduleKey, setModuleKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let alive = true;
    rbacApi
      .getMatrix()
      .then((data) => {
        if (alive) {
          setMatrix(normalise(data));
          setError('');
        }
      })
      .catch((err) => {
        if (alive) setError(apiErrorMessage(err, 'Could not load the permission matrix.'));
      });
    return () => {
      alive = false;
    };
  }, [reloadTick]);

  const dirty = pending.size > 0;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const serverHas = (roleId, code) => !!matrix?.grants.get(code)?.has(String(roleId));
  const effectiveHas = (roleId, code) => {
    const k = keyOf(roleId, code);
    return pending.has(k) ? pending.get(k) : serverHas(roleId, code);
  };
  const roleSet = (roleId) => new Set(index.allCodes.filter((c) => effectiveHas(roleId, c)));

  const setCell = (next, roleId, code, granted) => {
    const k = keyOf(roleId, code);
    if (serverHas(roleId, code) === granted) next.delete(k);
    else next.set(k, granted);
  };

  const toggle = (role, code) => {
    if (!canManage || role.is_locked) return;
    const on = effectiveHas(role.id, code);
    const next = new Map(pending);
    if (!on) {
      setCell(next, role.id, code, true);
      const auto = [...requirementsOf(index, code)].filter((r) => !effectiveHas(role.id, r));
      auto.forEach((r) => setCell(next, role.id, r, true));
      if (auto.length) {
        toast(`Also turned on ${auto.map((c) => `“${labelOf(index, c)}”`).join(', ')} for ${role.name}.`);
      }
    } else {
      const deps = activeDependents(index, code, roleSet(role.id));
      if (deps.length) {
        toast.error(
          `“${labelOf(index, code)}” is required by ${deps.map((c) => `“${labelOf(index, c)}”`).join(', ')} for ${role.name}. Turn those off first.`
        );
        return;
      }
      setCell(next, role.id, code, false);
    }
    setPending(next);
  };

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return index.modules
      .filter((m) => !moduleKey || m.key === moduleKey)
      .map((m) => ({
        module: m,
        perms: (m.permissions || []).filter(
          (p) => !q || `${p.label} ${p.code} ${p.description || ''} ${m.label}`.toLowerCase().includes(q)
        ),
      }))
      .filter((g) => g.perms.length);
  }, [index, query, moduleKey]);

  const changes = useMemo(
    () =>
      [...pending.entries()].map(([k, granted]) => {
        const [roleId, code] = k.split('|');
        const role = matrix?.roles.find((r) => String(r.id) === roleId);
        return { role_id: role ? role.id : Number(roleId), code, granted, roleName: role?.name || roleId };
      }),
    [pending, matrix]
  );

  const saveAll = async () => {
    const grants = changes.filter((c) => c.granted);
    const revokes = changes.filter((c) => !c.granted);
    const dangerGrants = grants.filter((c) => isDanger(index, c.code));
    const rolesTouched = [...new Set(changes.map((c) => c.roleName))];
    const ok = await confirmDialog({
      title: `Save ${changes.length} change${changes.length === 1 ? '' : 's'}?`,
      message:
        `Roles affected: ${rolesTouched.join(', ')}. ` +
        `${grants.length} permission${grants.length === 1 ? '' : 's'} granted, ${revokes.length} removed.` +
        (dangerGrants.length
          ? ` Includes ${dangerGrants.length} sensitive grant${dangerGrants.length === 1 ? '' : 's'}: ${dangerGrants
              .map((c) => `${labelOf(index, c.code)} → ${c.roleName}`)
              .join('; ')}.`
          : '') +
        ' Changes apply immediately to everyone with these roles.',
      confirmText: 'Save changes',
      danger: dangerGrants.length > 0,
    });
    if (!ok) return;
    setSaving(true);
    setSaveError('');
    try {
      const data = await rbacApi.patchMatrix(changes.map(({ role_id, code, granted }) => ({ role_id, code, granted })));
      setMatrix(normalise(data));
      setPending(new Map());
      toast.success('Permission matrix saved.');
      refreshUser?.();
      onChanged?.();
    } catch (err) {
      setSaveError(apiErrorMessage(err, 'Could not save the matrix. Nothing was changed.'));
    } finally {
      setSaving(false);
    }
  };

  const discard = async () => {
    const ok = await confirmDialog({
      title: 'Discard pending changes?',
      message: `${pending.size} change${pending.size === 1 ? '' : 's'} will be lost.`,
      confirmText: 'Discard',
      danger: true,
    });
    if (ok) {
      setPending(new Map());
      setSaveError('');
    }
  };

  if (error) {
    return (
      <Banner tone="danger" icon={AlertTriangle} title="Couldn't load the matrix" role="alert">
        {error}{' '}
        <button type="button" className="btn-text" onClick={() => setReloadTick((t) => t + 1)}>
          Try again
        </button>
      </Banner>
    );
  }
  if (!matrix) {
    return <div className="glass-card skeleton" style={{ height: 320 }} aria-label="Loading permission matrix" />;
  }

  const roles = matrix.roles;

  return (
    <div className="rbac-matrix-shell">
      <div className="rbac-filterbar">
        <div className="rbac-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="glass-input"
            placeholder="Filter permissions…"
            aria-label="Filter permissions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <label className="rbac-inline-select">
          <span className="sr-only">Module</span>
          <select className="glass-input" value={moduleKey} onChange={(e) => setModuleKey(e.target.value)}>
            <option value="">All modules</option>
            {index.modules.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!canManage && (
        <p className="rbac-muted">You have view-only access. Changing permissions needs “Manage roles &amp; permissions”.</p>
      )}

      <div className="rbac-matrix-wrap" tabIndex={0} role="region" aria-label="Permission matrix, scrollable">
        <table className="rbac-matrix">
          <caption className="sr-only">Permissions (rows) granted to each role (columns)</caption>
          <thead>
            <tr>
              <th scope="col" className="rbac-matrix-corner">
                Permission
              </th>
              {roles.map((r) => {
                const count = index.allCodes.filter((c) => effectiveHas(r.id, c)).length;
                return (
                  <th key={r.id} scope="col" className="rbac-matrix-role">
                    <span className="rbac-matrix-role-name">
                      <ColorDot color={r.color} />
                      {r.name}
                      {r.is_locked && <Lock size={12} aria-label="locked" />}
                    </span>
                    <span className="rbac-muted">
                      {count}/{index.total}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          {groups.map(({ module: m, perms }) => (
            <tbody key={m.key}>
              <tr className="rbac-matrix-group">
                <th scope="colgroup" colSpan={roles.length + 1}>
                  <span>{m.label}</span>
                </th>
              </tr>
              {perms.map((p) => (
                <tr key={p.code}>
                  <th scope="row" className="rbac-matrix-perm">
                    <span className="rbac-matrix-perm-label">
                      {p.label}
                      {p.danger && <AlertTriangle size={12} className="rbac-danger-icon" aria-label="sensitive" />}
                    </span>
                    <code className="rbac-code">{p.code}</code>
                  </th>
                  {roles.map((r) => {
                    const on = effectiveHas(r.id, p.code);
                    const isPending = pending.has(keyOf(r.id, p.code));
                    const locked = r.is_locked || !canManage;
                    return (
                      <td key={r.id} className={`rbac-matrix-cell ${isPending ? 'is-pending' : ''}`}>
                        {locked ? (
                          <span className={`rbac-cell-static ${on ? 'is-on' : ''}`}>
                            {on && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                            <span className="sr-only">{on ? 'Granted' : 'Not granted'}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={on}
                            aria-label={`${p.label} for ${r.name}${isPending ? ' (unsaved)' : ''}`}
                            className={`rbac-cell-btn ${on ? 'is-on' : ''}`}
                            onClick={() => toggle(r, p.code)}
                          >
                            {on && <Check size={14} strokeWidth={3} aria-hidden="true" />}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {groups.length === 0 && <p className="rbac-empty">No permissions match your filter.</p>}

      {canManage && (dirty || saveError) && (
        <div className="rbac-pending-bar" role="region" aria-label="Pending changes">
          {saveError ? (
            <span className="rbac-pending-error" role="alert">
              <AlertTriangle size={16} aria-hidden="true" /> {saveError}
            </span>
          ) : (
            <span aria-live="polite">
              <strong>{pending.size}</strong> pending change{pending.size === 1 ? '' : 's'}
            </span>
          )}
          <div className="rbac-pending-actions">
            {dirty && (
              <button type="button" className="btn-secondary" onClick={discard} disabled={saving}>
                <RotateCcw size={16} aria-hidden="true" /> Discard
              </button>
            )}
            {dirty && (
              <button type="button" className="btn-primary" onClick={saveAll} disabled={saving}>
                <Save size={16} aria-hidden="true" /> {saving ? 'Saving…' : 'Save changes'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default PermissionMatrix;
