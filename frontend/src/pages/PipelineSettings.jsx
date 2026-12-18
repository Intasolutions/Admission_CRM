import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { pipelinesApi, serverMessage } from '../api/pipelines';
import { useAuth } from '../context/AuthContext';
import Dialog from '../components/ui/Dialog';
import { confirmDialog, promptDialog } from '../components/ui/confirm';
import usePipelines from '../features/pipelines/usePipelines';

const labelStyle = { display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' };

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// One small badge ("Default", "Archived")
const Tag = ({ tone, children }) => (
  <span className={`badge badge-${tone}`} style={{ textTransform: 'none', padding: '2px 10px' }}>{children}</span>
);

/** The "New pipeline" / "Rename pipeline" dialog. */
const PipelineFormDialog = ({ state, onClose, onSaved }) => {
  const editing = state?.mode === 'edit';
  const [name, setName] = useState(editing ? state.pipeline.name : '');
  const [description, setDescription] = useState(editing ? (state.pipeline.description || '') : '');
  const [exitStages, setExitStages] = useState(true);   // a new pipeline starts with Lost, Next Intake and Domestic (from the Stage library)
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!name.trim()) { setError('Give the pipeline a name.'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { name: name.trim(), description: description.trim(), ...(!editing && exitStages ? { start_with_exit_stages: true } : {}) };
      const saved = editing ? await pipelinesApi.update(state.pipeline.id, body) : await pipelinesApi.create(body);
      onSaved(saved, editing);
    } catch (err) {
      setError(serverMessage(err, 'The pipeline could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => { if (!saving) onClose(); }}
      title={editing ? 'Edit pipeline' : 'New pipeline'}
      maxWidth={500}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="pipeline-form" className="btn-primary" disabled={saving}>
            {saving ? 'Saving…' : (editing ? 'Save changes' : 'Create pipeline')}
          </button>
        </>
      )}
    >
      <form id="pipeline-form" onSubmit={submit} noValidate>
        {!editing && (
          <p className="ui-dialog-message">
            A pipeline is one path a lead follows, from first contact to enrolled. After you create it you can add its stages and its form fields.
          </p>
        )}
        <label htmlFor="pipeline-name" style={labelStyle}>Pipeline name</label>
        <input
          id="pipeline-name"
          className="glass-input"
          placeholder="e.g. Short courses"
          value={name}
          onChange={(e) => { setName(e.target.value); setError(''); }}
          maxLength={100}
        />
        <label htmlFor="pipeline-description" style={{ ...labelStyle, marginTop: 14 }}>What is it for? (optional)</label>
        <textarea
          id="pipeline-description"
          className="glass-input"
          rows={3}
          style={{ resize: 'vertical' }}
          placeholder="e.g. Students who want a 6-month diploma"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        {!editing && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 14, fontSize: 14, cursor: 'pointer' }}>
            <input
              type="checkbox" id="pipeline-exit-stages" checked={exitStages} onChange={(e) => setExitStages(e.target.checked)}
              style={{ width: 18, height: 18, marginTop: 1, accentColor: 'var(--brand-blue)', flexShrink: 0 }}
            />
            <span>
              Start with the Lost, Next Intake and Domestic stages
              <span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)' }}>
                The rules always need them. You then search the Stage library for the other stages.
              </span>
            </span>
          </label>
        )}
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

const PipelineSettings = () => {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canManage = can('settings.stages');
  const { pipelines, loading, error, reload } = usePipelines();
  const [health, setHealth] = useState({});
  const [dialog, setDialog] = useState(null);
  const [busyId, setBusyId] = useState(null);

  // The warnings of every pipeline, so a problem is visible without opening each one
  useEffect(() => {
    if (!canManage || pipelines.length === 0) return undefined;
    let alive = true;
    Promise.all(pipelines.map((p) => pipelinesApi.health(p.id).then((list) => [p.id, list]).catch(() => [p.id, null])))
      .then((pairs) => { if (alive) setHealth(Object.fromEntries(pairs)); });
    return () => { alive = false; };
  }, [pipelines, canManage]);

  const run = async (pipeline, action, successMessage) => {
    setBusyId(pipeline.id);
    try {
      await action();
      if (successMessage) toast.success(successMessage);
      reload();
    } catch (err) {
      toast.error(serverMessage(err, 'That did not work. Please try again.'));
    } finally {
      setBusyId(null);
    }
  };

  const makeDefault = async (p) => {
    const ok = await confirmDialog({
      title: 'Make this the default pipeline?',
      message: `"${p.name}" becomes the pipeline leads with no campaign start in when nobody picks one (website forms, imports, walk-ins). A new campaign that is not given a pipeline uses it too. Leads of a campaign always follow their campaign's pipeline.`,
      confirmText: 'Make default',
    });
    if (ok) run(p, () => pipelinesApi.update(p.id, { is_default: true }), `${p.name} is now the default pipeline`);
  };

  const archive = async (p) => {
    const ok = await confirmDialog({
      title: 'Archive this pipeline?',
      message: `"${p.name}" will no longer be offered when adding a lead, connecting a campaign or importing. Its leads stay exactly where they are and you can restore it any time. A pipeline that campaigns use cannot be archived: change their pipeline first.`,
      confirmText: 'Archive',
      danger: true,
    });
    if (ok) run(p, () => pipelinesApi.update(p.id, { is_active: false }), `${p.name} archived`);
  };

  const restore = (p) => run(p, () => pipelinesApi.update(p.id, { is_active: true }), `${p.name} restored`);

  const copy = async (p) => {
    const name = await promptDialog({
      title: 'Copy this pipeline',
      message: 'The copy gets the same stages and the same form fields. Leads are not copied.',
      label: 'Name of the new pipeline',
      defaultValue: `${p.name} (copy)`,
      required: true,
      confirmText: 'Copy pipeline',
    });
    if (!name) return;
    run(p, () => pipelinesApi.copy(p.id, name), `Copied as "${name}"`);
  };

  const remove = async (p) => {
    const ok = await confirmDialog({
      title: 'Delete this pipeline?',
      message: `Delete "${p.name}" with its stages and field settings? This cannot be undone. A pipeline that campaigns use cannot be deleted.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (ok) run(p, () => pipelinesApi.remove(p.id), `${p.name} deleted`);
  };

  const onSaved = (saved, wasEditing) => {
    setDialog(null);
    if (wasEditing) {
      toast.success('Pipeline updated');
      reload();
    } else {
      toast.success(`${saved.name} created. Now add its stages.`);
      navigate(`/settings/pipelines/${saved.id}?tab=stages`);
    }
  };

  return (
    <div className="page-container">
      <div className="page-header-responsive" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/settings" className="icon-btn" aria-label="Back to settings">
            <ArrowLeft size={20} aria-hidden="true" />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>Pipelines</h1>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              Each pipeline is its own path from first contact to enrolled, with its own stages and its own form fields.
              A campaign is connected to one pipeline, and its leads follow that pipeline&apos;s stages.
            </p>
          </div>
        </div>
        {canManage && (
          <button type="button" className="btn-primary" style={{ display: 'flex', alignItems: 'center', gap: 8 }} onClick={() => setDialog({ mode: 'create' })}>
            <Plus size={18} aria-hidden="true" /> New pipeline
          </button>
        )}
      </div>

      {loading && <p role="status">Loading pipelines…</p>}
      {error && !loading && (
        <div className="rbac-banner rbac-banner--danger" role="alert">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>The pipelines could not be loaded. <button type="button" className="btn-text" onClick={reload}>Try again</button></span>
        </div>
      )}

      {!loading && !error && pipelines.length === 0 && (
        <div className="glass-card" style={{ textAlign: 'center', padding: 48 }}>
          <p style={{ color: 'var(--text-secondary)' }}>There are no pipelines yet. Create the first one to start adding leads.</p>
        </div>
      )}

      <ul aria-label="Pipelines" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
        {pipelines.map((p) => {
          const warnings = (health[p.id] || []).filter((h) => h.level === 'warning');
          const busy = busyId === p.id;
          const canDelete = canManage && !p.is_default && p.lead_count === 0;
          return (
            <li key={p.id} className="glass-card" data-testid={`pipeline-row-${p.id}`} style={{ opacity: p.is_active ? 1 : 0.8 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <h2 style={{ fontSize: '20px', margin: 0 }}>
                      <Link to={`/settings/pipelines/${p.id}`} style={{ color: 'inherit' }}>{p.name}</Link>
                    </h2>
                    {p.is_default && <Tag tone="indigo">Default</Tag>}
                    {!p.is_active && <Tag tone="amber">Archived</Tag>}
                  </div>
                  {p.description && <p style={{ color: 'var(--text-secondary)', margin: '6px 0 0', fontSize: '14px' }}>{p.description}</p>}
                  <p style={{ color: 'var(--text-secondary)', margin: '8px 0 0', fontSize: '13px' }}>
                    {plural(p.stage_count ?? 0, 'stage', 'stages')}
                    {p.lead_count !== null && p.lead_count !== undefined && <> &middot; {plural(p.lead_count, 'lead', 'leads')}</>}
                  </p>
                  <p style={{ color: 'var(--text-secondary)', margin: '6px 0 0', fontSize: '13px', overflowWrap: 'anywhere' }}>
                    {(p.campaigns || []).length > 0
                      ? <>Used by: <strong>{p.campaigns.map((c) => c.name).join(', ')}</strong></>
                      : 'Not used by a campaign yet'}
                  </p>
                  {warnings.length > 0 && (
                    <p style={{ margin: '8px 0 0', fontSize: '13px', color: 'var(--warning-text)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AlertTriangle size={14} aria-hidden="true" />
                      <Link to={`/settings/pipelines/${p.id}`} style={{ color: 'inherit', fontWeight: 600 }}>
                        {plural(warnings.length, 'thing needs', 'things need')} your attention
                      </Link>
                    </p>
                  )}
                </div>

                {canManage && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <Link to={`/settings/pipelines/${p.id}`} className="btn-primary" aria-label={`Open ${p.name}`}>Open</Link>
                    <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${p.name}`} onClick={() => setDialog({ mode: 'edit', pipeline: p })}>Rename</button>
                    <button type="button" className="btn-secondary" disabled={busy} aria-label={`Copy ${p.name}`} onClick={() => copy(p)}>Copy</button>
                    {p.is_active && !p.is_default && (
                      <button type="button" className="btn-secondary" disabled={busy} aria-label={`Make ${p.name} the default`} onClick={() => makeDefault(p)}>Make default</button>
                    )}
                    {p.is_active ? (
                      !p.is_default && (
                        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Archive ${p.name}`} onClick={() => archive(p)}>Archive</button>
                      )
                    ) : (
                      <button type="button" className="btn-secondary" disabled={busy} aria-label={`Restore ${p.name}`} onClick={() => restore(p)}>Restore</button>
                    )}
                    {canDelete && (
                      <button type="button" className="btn-danger" disabled={busy} aria-label={`Delete ${p.name}`} onClick={() => remove(p)}>Delete</button>
                    )}
                  </div>
                )}
              </div>
              {canManage && !canDelete && !p.is_default && p.lead_count > 0 && (
                <p style={{ color: 'var(--text-secondary)', margin: '10px 0 0', fontSize: '12px' }}>
                  A pipeline that has leads cannot be deleted. Archive it to hide it from new work.
                </p>
              )}
              {p.is_default && (
                <p style={{ color: 'var(--text-secondary)', margin: '10px 0 0', fontSize: '12px' }}>
                  Leads with no campaign start here unless the person picks another pipeline (a course can have its own too), and a new campaign that is not given a pipeline uses it.
                  To archive or delete it, make another pipeline the default first.
                </p>
              )}
            </li>
          );
        })}
      </ul>

      {dialog && <PipelineFormDialog state={dialog} onClose={() => setDialog(null)} onSaved={onSaved} />}
    </div>
  );
};

export default PipelineSettings;
