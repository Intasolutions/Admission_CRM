import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, ArrowLeft, Info, Lock, RotateCcw, Save, Users } from 'lucide-react';
import Dialog from '../../components/ui/Dialog';
import { confirmDialog } from '../../components/ui/confirm';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import PermissionTree from './PermissionTree';
import { Banner, ColorDot, LockedBadge, PermChip, ScopePicker, SystemBadge } from './RbacControls';
import PipelineAccess from './PipelineAccess';
import { pipelineNames, samePipelines, usePipelineChoices } from './pipelineChoices';
import { PRESET_COLORS, diffSets, displayName, isDanger, labelOf, scopeLabel } from './catalog';

const FIELD_LABELS = { name: 'Name', description: 'Description', color: 'Colour', lead_scope: 'Lead scope', pipeline_access: 'Team', pipeline_ids: 'Pipelines' };
const FIELDS = Object.keys(FIELD_LABELS);

const blankRole = () => ({
  form: { name: '', description: '', color: PRESET_COLORS[0], lead_scope: 'own', pipeline_access: 'all', pipeline_ids: [] },
  perms: new Set(),
});

const fromRole = (role, index) => ({
  form: {
    name: role.name || '',
    description: role.description || '',
    color: role.color || PRESET_COLORS[0],
    lead_scope: role.lead_scope || 'own',
    pipeline_access: role.pipeline_access || 'all',
    pipeline_ids: role.pipeline_ids || [],
  },
  perms: new Set(role.is_locked ? index.allCodes : role.permissions || []),
});

const RoleEditor = ({ roleId, index, canManage, onBack, onSaved, onDirtyChange, onShowUsers, refreshUser }) => {
  const isNew = roleId === 'new';
  const [role, setRole] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [baseline, setBaseline] = useState(() => (isNew ? blankRole() : null));
  const [form, setForm] = useState(() => (isNew ? blankRole().form : null));
  const [perms, setPerms] = useState(() => (isNew ? new Set() : null));
  const [nameError, setNameError] = useState('');
  const [reviewOpen, setReviewOpen] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const [members, setMembers] = useState(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const pipelineChoices = usePipelineChoices();

  useEffect(() => {
    if (isNew) return undefined;
    let alive = true;
    rbacApi
      .getRole(roleId)
      .then((r) => {
        if (!alive) return;
        const b = fromRole(r, index);
        setRole(r);
        setBaseline(b);
        setForm(b.form);
        setPerms(b.perms);
      })
      .catch((err) => {
        if (alive) setLoadError(apiErrorMessage(err, 'Could not load this role.'));
      });
    return () => {
      alive = false;
    };
  }, [isNew, roleId, index]);

  const readOnly = !canManage || !!role?.is_locked;

  const diff = useMemo(() => {
    if (!baseline || !form || !perms) return { fields: [], added: [], removed: [], count: 0 };
    const fields = FIELDS.filter((k) => (k === 'pipeline_ids' ? !samePipelines(form[k], baseline.form[k]) : (form[k] || '') !== (baseline.form[k] || '')));
    const { added, removed } = diffSets(baseline.perms, perms);
    const byDanger = (a, b) => Number(isDanger(index, b)) - Number(isDanger(index, a));
    added.sort(byDanger);
    removed.sort(byDanger);
    return { fields, added, removed, count: fields.length + added.length + removed.length };
  }, [baseline, form, perms, index]);

  const dirty = !readOnly && diff.count > 0;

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

  const setField = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (k === 'name') setNameError('');
  };

  const handleBack = async () => {
    if (dirty) {
      const ok = await confirmDialog({
        title: 'Discard unsaved changes?',
        message: `You have ${diff.count} unsaved change${diff.count === 1 ? '' : 's'} to this role.`,
        confirmText: 'Discard changes',
        cancelText: 'Keep editing',
        danger: true,
      });
      if (!ok) return;
    }
    onBack();
  };

  const handleDiscard = async () => {
    const ok = await confirmDialog({
      title: 'Discard changes?',
      message: `Revert ${diff.count} change${diff.count === 1 ? '' : 's'} to the last saved version.`,
      confirmText: 'Discard',
      danger: true,
    });
    if (!ok) return;
    setForm(baseline.form);
    setPerms(baseline.perms);
    setSaveError('');
  };

  const openReview = () => {
    if (!form.name.trim()) {
      setNameError('Give the role a name.');
      document.getElementById('rbac-role-name')?.focus();
      return;
    }
    setSaveError('');
    setReviewOpen(true);
  };

  const save = async () => {
    setSaving(true);
    setSaveError('');
    const body = {};
    if (isNew) {
      Object.assign(body, form, { name: form.name.trim(), permissions: [...perms] });
    } else {
      diff.fields.forEach((k) => {
        body[k] = k === 'name' ? form.name.trim() : form[k];
      });
      if (diff.added.length || diff.removed.length) body.permissions = [...perms];
    }
    try {
      const saved = isNew ? await rbacApi.createRole(body) : await rbacApi.updateRole(role.id, body);
      const b = fromRole(saved, index);
      const autoAdded = [...b.perms].filter((c) => !perms.has(c));
      setRole(saved);
      setBaseline(b);
      setForm(b.form);
      setPerms(b.perms);
      setReviewOpen(false);
      toast.success(isNew ? `Created “${saved.name}”.` : `Saved “${saved.name}”.`);
      if (autoAdded.length) {
        toast(`The server also enabled ${autoAdded.map((c) => labelOf(index, c)).join(', ')} (required).`);
      }
      // Your own permissions may have changed
      refreshUser?.();
      onSaved?.(saved, isNew);
    } catch (err) {
      setSaveError(apiErrorMessage(err, 'Could not save this role.'));
    } finally {
      setSaving(false);
    }
  };

  const toggleMembers = () => {
    const next = !membersOpen;
    setMembersOpen(next);
    if (next && members === null && role) {
      rbacApi
        .roleUsers(role.id)
        .then(setMembers)
        .catch((err) => {
          setMembers([]);
          toast.error(apiErrorMessage(err, 'Could not load users for this role.'));
        });
    }
  };

  if (loadError) {
    return (
      <div className="glass-card" style={{ padding: 24 }}>
        <Banner tone="danger" icon={AlertTriangle} title="Couldn't open role" role="alert">
          {loadError}
        </Banner>
        <button type="button" className="btn-secondary" onClick={onBack} style={{ marginTop: 16 }}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to roles
        </button>
      </div>
    );
  }

  if (!form || !perms) {
    return (
      <div className="glass-card" style={{ padding: 24 }} aria-busy="true">
        <div className="loading-spinner" aria-hidden="true" />
        <span className="sr-only">Loading role…</span>
      </div>
    );
  }

  const title = isNew ? 'New role' : readOnly ? role?.name : `Edit ${role?.name || 'role'}`;
  const dangerAdded = diff.added.filter((c) => isDanger(index, c));

  return (
    <div className="rbac-editor">
      <div className="rbac-editor-bar">
        <button type="button" className="icon-btn" onClick={handleBack} aria-label="Back to roles">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div className="rbac-editor-heading">
          <ColorDot color={form.color} size={14} />
          <h2>{title}</h2>
          {role?.is_system && <SystemBadge />}
          {role?.is_locked && <LockedBadge />}
        </div>
        {!readOnly && (
          <div className="rbac-editor-save">
            <span className={`rbac-unsaved ${dirty ? 'is-dirty' : ''}`} aria-live="polite">
              {dirty ? `${diff.count} unsaved change${diff.count === 1 ? '' : 's'}` : isNew ? 'Not saved yet' : 'All changes saved'}
            </span>
            {dirty && !isNew && (
              <button type="button" className="btn-secondary" onClick={handleDiscard}>
                <RotateCcw size={16} aria-hidden="true" /> Discard
              </button>
            )}
            <button type="button" className="btn-primary" onClick={openReview} disabled={!dirty && !isNew}>
              <Save size={16} aria-hidden="true" /> {isNew ? 'Create role' : 'Review & save'}
            </button>
          </div>
        )}
      </div>

      {role?.is_locked && (
        <Banner tone="info" icon={Lock} title="This role can't be changed">
          The Administrator role always has every permission and access to all leads, so there is always someone who
          can manage access. It can't be edited, renamed or deleted. To make a custom version, duplicate it.
        </Banner>
      )}
      {!canManage && !role?.is_locked && (
        <Banner tone="info" icon={Info} title="View only">
          You can see this role, but only people who can “Manage roles and access” can change it.
        </Banner>
      )}
      {saveError && !reviewOpen && (
        <Banner tone="danger" icon={AlertTriangle} title="Not saved" role="alert">
          {saveError}
        </Banner>
      )}

      <div className="rbac-editor-grid">
        <div className="rbac-editor-side">
          <section className="glass-card rbac-panel" aria-labelledby="rbac-details-h">
            <h3 id="rbac-details-h" className="rbac-panel-title">Details</h3>
            <div className="rbac-field">
              <label className="ui-label" htmlFor="rbac-role-name">
                Role name
              </label>
              <input
                id="rbac-role-name"
                className="glass-input"
                value={form.name}
                maxLength={64}
                readOnly={readOnly}
                aria-invalid={!!nameError}
                aria-describedby={nameError ? 'rbac-role-name-err' : undefined}
                onChange={(e) => setField('name', e.target.value)}
                data-autofocus={isNew ? true : undefined}
              />
              {nameError && (
                <p id="rbac-role-name-err" className="ui-field-error" role="alert">
                  {nameError}
                </p>
              )}
            </div>
            <div className="rbac-field">
              <label className="ui-label" htmlFor="rbac-role-desc">
                Description
              </label>
              <textarea
                id="rbac-role-desc"
                className="glass-input"
                rows={3}
                value={form.description}
                readOnly={readOnly}
                placeholder="What is this role for?"
                onChange={(e) => setField('description', e.target.value)}
              />
            </div>
            <fieldset className="rbac-field rbac-colors" disabled={readOnly}>
              <legend className="ui-label">Colour</legend>
              <div className="rbac-swatches">
                {PRESET_COLORS.map((c) => (
                  <label key={c} className="rbac-swatch" style={{ '--swatch': c }} title={c}>
                    <input
                      type="radio"
                      name="rbac-role-color"
                      value={c}
                      checked={form.color.toLowerCase() === c}
                      onChange={() => setField('color', c)}
                    />
                    <span aria-hidden="true" />
                    <span className="sr-only">{c}</span>
                  </label>
                ))}
                <label className="rbac-swatch-custom" title="Custom colour">
                  <span className="sr-only">Custom colour</span>
                  <input type="color" value={form.color} onChange={(e) => setField('color', e.target.value)} />
                </label>
              </div>
            </fieldset>
          </section>

          <section className="glass-card rbac-panel" aria-label="Which leads can they see?">
            <ScopePicker
              value={form.lead_scope}
              onChange={(v) => setField('lead_scope', v)}
              scopes={index.scopes}
              disabled={readOnly}
              legend="Which leads can people with this role see?"
            />
            <ScopePicker
              value={form.pipeline_access}
              onChange={(v) => setField('pipeline_access', v)}
              scopes={index.pipelines}
              disabled={readOnly}
              legend="Which team's stages can they work in?"
            />
            <PipelineAccess
              value={form.pipeline_ids}
              onChange={(v) => setField('pipeline_ids', v)}
              choices={pipelineChoices}
              disabled={readOnly}
              legend="Which pipelines can they work in?"
              idPrefix="role-pipeline"
            />
          </section>

          {role && !isNew && (
            <section className="glass-card rbac-panel">
              <button type="button" className="rbac-module-toggle" aria-expanded={membersOpen} onClick={toggleMembers}>
                <Users size={16} aria-hidden="true" />
                <span className="rbac-module-title">Users with this role</span>
                <span className="rbac-count-pill">{role.user_count ?? 0}</span>
              </button>
              {membersOpen && (
                <div style={{ marginTop: 8 }}>
                  {members === null ? (
                    <p className="rbac-muted">Loading…</p>
                  ) : members.length === 0 ? (
                    <p className="rbac-muted">No users have this role.</p>
                  ) : (
                    <ul className="rbac-member-list" role="list">
                      {members.map((u) => (
                        <li key={u.id}>
                          <span>{displayName(u)}</span>
                          <span className="rbac-muted">@{u.username}</span>
                          {u.is_active === false && <span className="badge badge-rose">Inactive</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {onShowUsers && (
                    <button type="button" className="btn-text" onClick={() => onShowUsers(role)}>
                      Manage in Users &amp; access
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </div>

        <section className="glass-card rbac-panel rbac-editor-main" aria-labelledby="rbac-perms-h">
          <h3 id="rbac-perms-h" className="rbac-panel-title">Permissions</h3>
          <p className="rbac-muted" style={{ marginTop: 0 }}>
            Turning a permission on also turns on what it needs. A permission can't be turned off while another one
            depends on it.
          </p>
          <PermissionTree
            index={index}
            value={perms}
            onChange={setPerms}
            baseline={isNew ? undefined : baseline.perms}
            readOnly={readOnly}
          />
        </section>
      </div>

      <Dialog
        open={reviewOpen}
        onClose={() => !saving && setReviewOpen(false)}
        title={isNew ? `Create “${form.name.trim()}”?` : `Save changes to “${role?.name}”?`}
        maxWidth={560}
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setReviewOpen(false)} disabled={saving}>
              Keep editing
            </button>
            <button type="button" className="btn-primary" onClick={save} disabled={saving} data-autofocus>
              {saving ? 'Saving…' : isNew ? 'Create role' : 'Save changes'}
            </button>
          </>
        }
      >
        {saveError && (
          <Banner tone="danger" icon={AlertTriangle} title="Not saved" role="alert">
            {saveError}
          </Banner>
        )}
        {!isNew && role?.user_count > 0 && (
          <p className="ui-dialog-message">
            Changes apply immediately to {role.user_count} user{role.user_count === 1 ? '' : 's'} with this role.
          </p>
        )}
        {isNew && (
          <p className="ui-dialog-message">
            {perms.size} permission{perms.size === 1 ? '' : 's'} · {scopeLabel(index, form.lead_scope)}
          </p>
        )}
        {dangerAdded.length > 0 && (
          <Banner tone="warning" icon={AlertTriangle} title={`${dangerAdded.length} sensitive permission${dangerAdded.length === 1 ? '' : 's'}`}>
            Review these carefully: they allow deleting data or changing who can access the system.
          </Banner>
        )}
        {!isNew && diff.fields.length > 0 && (
          <div className="rbac-diff-block">
            <h4>Details</h4>
            <ul role="list">
              {diff.fields.map((k) => {
                const fmt = (v) => (k === 'pipeline_ids' ? pipelineNames(v, pipelineChoices) : k === 'lead_scope' ? scopeLabel(index, v) : k === 'pipeline_access' ? (index.pipelines.find((p) => p.key === v)?.label || v) : v || '(empty)');
                return (
                  <li key={k}>
                    <strong>{FIELD_LABELS[k]}:</strong>{' '}
                    {k === 'color' ? <ColorDot color={baseline.form[k]} /> : null} <del>{fmt(baseline.form[k])}</del> →{' '}
                    {k === 'color' ? <ColorDot color={form[k]} /> : null} <ins>{fmt(form[k])}</ins>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {diff.added.length > 0 && (
          <div className="rbac-diff-block">
            <h4>{isNew ? 'Permissions' : `Adding ${diff.added.length}`}</h4>
            <div className="rbac-chip-row">
              {diff.added.map((c) => (
                <PermChip key={c} code={c} label={labelOf(index, c)} tone="added" danger={isDanger(index, c)} />
              ))}
            </div>
          </div>
        )}
        {diff.removed.length > 0 && (
          <div className="rbac-diff-block">
            <h4>Removing {diff.removed.length}</h4>
            <div className="rbac-chip-row">
              {diff.removed.map((c) => (
                <PermChip key={c} code={c} label={labelOf(index, c)} tone="removed" danger={isDanger(index, c)} />
              ))}
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};

export default RoleEditor;
