import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { EXIT_KINDS } from '../../constants/stageKinds';
import { FIELD_TYPE_LABELS, customFieldsApi, pipelineFieldsApi, pipelinesApi, serverMessage } from '../../api/pipelines';
import { useAuth } from '../../context/AuthContext';
import Dialog from '../../components/ui/Dialog';
import { confirmDialog } from '../../components/ui/confirm';
import FieldForm from './FieldForm';
import { EMPTY_FIELD_FORM, fieldBody, optionsFromText } from './fieldFormState';

const smallLabel = { display: 'block', fontSize: '11px', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '4px' };

// What the "Required?" select shows for a field of this pipeline
const requiredValue = (f) => (f.required ? (f.required_from_stage ? String(f.required_from_stage) : 'always') : 'optional');

// The "Section" box saves when you leave it
const SectionInput = ({ field, disabled, onSave }) => {
  const [value, setValue] = useState(field.section || '');
  return (
    <input
      className="glass-input"
      aria-label={`Section for ${field.label}`}
      placeholder="e.g. Exam details"
      maxLength={100}
      value={value}
      disabled={disabled}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => { if (value.trim() !== (field.section || '')) onSave(value.trim()); }}
      style={{ minWidth: 140 }}
    />
  );
};

const FieldRow = ({ field, attachedCount, attachedIndex, stages, canManage, busy, onChange, onMove, onRemove }) => {
  const attached = field.source === 'pipeline';
  return (
    <li className="glass-card" data-testid={`field-row-${field.id}`} style={{ padding: '14px 16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <div style={{ minWidth: 0, flex: '1 1 220px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: '15px' }}>{field.label}</strong>
            {!attached && <span className="badge badge-indigo" style={{ textTransform: 'none', padding: '2px 10px' }}>All pipelines</span>}
            {field.required && !field.required_from_stage && <span className="badge badge-rose" style={{ textTransform: 'none', padding: '2px 10px' }}>Required</span>}
            {field.required && field.required_from_stage && (
              <span className="badge badge-amber" style={{ textTransform: 'none', padding: '2px 10px' }}>Required from &ldquo;{field.required_from_stage_name}&rdquo;</span>
            )}
          </div>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
            {FIELD_TYPE_LABELS[field.field_type] || field.field_type}
            {field.help_text ? <> &middot; {field.help_text}</> : null}
          </p>
          {!attached && (
            <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--text-secondary)' }}>
              This field is on every pipeline. To change it, use Settings &gt; Custom Fields.
            </p>
          )}
        </div>

        {attached && canManage && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
            <div>
              <span style={smallLabel}>Required?</span>
              <select
                className="glass-input"
                aria-label={`Is ${field.label} required?`}
                value={requiredValue(field)}
                disabled={busy}
                onChange={(e) => onChange(field, e.target.value === 'optional'
                  ? { required: false }
                  : e.target.value === 'always'
                    ? { required: true, required_from_stage_id: null }
                    : { required_from_stage_id: Number(e.target.value) })}
              >
                <option value="optional">No, optional</option>
                <option value="always">Yes, always</option>
                {stages.map((s) => <option key={s.id} value={s.id}>Yes, from the stage &ldquo;{s.name}&rdquo;</option>)}
              </select>
            </div>
            <div>
              <span style={smallLabel}>Section</span>
              <SectionInput key={`${field.link_id}-${field.section}`} field={field} disabled={busy} onSave={(section) => onChange(field, { section })} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '13px', fontWeight: 600, cursor: 'pointer', minHeight: 44 }}>
              <input
                type="checkbox"
                checked={field.on_website}
                disabled={busy}
                aria-label={`Ask ${field.label} on the website form`}
                onChange={(e) => onChange(field, { on_website: e.target.checked })}
                style={{ width: 18, height: 18 }}
              />
              Ask on website form
            </label>
            <div style={{ display: 'flex', gap: 4 }}>
              <button type="button" className="icon-btn" aria-label={`Move ${field.label} up`} title="Move up" disabled={busy || attachedIndex === 0} onClick={() => onMove(attachedIndex, -1)}>
                <ArrowUp size={16} aria-hidden="true" />
              </button>
              <button type="button" className="icon-btn" aria-label={`Move ${field.label} down`} title="Move down" disabled={busy || attachedIndex === attachedCount - 1} onClick={() => onMove(attachedIndex, 1)}>
                <ArrowDown size={16} aria-hidden="true" />
              </button>
              <button type="button" className="icon-btn" aria-label={`Remove ${field.label} from this pipeline`} title="Remove from this pipeline" disabled={busy} onClick={() => onRemove(field)} style={{ color: '#dc2626' }}>
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
};

/** The "new field in this pipeline" dialog. */
const NewFieldDialog = ({ pipelineId, stages, onClose, onCreated }) => {
  const [form, setForm] = useState(EMPTY_FIELD_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.label.trim()) { setError('Give the field a name.'); return; }
    if (form.field_type === 'dropdown' && optionsFromText(form.optionsText).length === 0) { setError('Add at least one choice to a dropdown.'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { pipeline_id: pipelineId, new_field: fieldBody(form) };
      if (form.requiredMode === 'always') body.required = true;
      else if (form.requiredMode !== 'optional') { body.required = true; body.required_from_stage_id = Number(form.requiredMode); }
      await pipelineFieldsApi.attach(body);
      onCreated(form.label.trim());
    } catch (err) {
      setError(serverMessage(err, 'The field could not be created.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => { if (!saving) onClose(); }}
      title="Create a new field for this pipeline"
      maxWidth={560}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="new-pipeline-field-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Create field'}</button>
        </>
      )}
    >
      <form id="new-pipeline-field-form" onSubmit={submit} noValidate>
        <FieldForm form={form} setForm={setForm} mode="pipeline" stages={stages} idPrefix="newfield" />
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

/**
 * Settings > Pipelines > (one pipeline) > Fields: the fields a lead of this pipeline carries.
 * Fields marked "All pipelines" are shown first and are read-only here; the rest are attached to this pipeline
 * and can be required, required from a stage, sectioned, asked on the website form, re-ordered or removed.
 */
const PipelineFieldsTab = ({ pipelineId, onChanged }) => {
  const { can } = useAuth();
  const canManage = can('settings.custom_fields');
  const [data, setData] = useState({ loading: true, error: false, fields: [], library: [], stages: [] });
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      pipelinesApi.fields(pipelineId),
      customFieldsApi.list().catch(() => []),
      pipelinesApi.stages(pipelineId),
    ])
      .then(([fields, library, stages]) => { if (alive) setData({ loading: false, error: false, fields, library, stages }); })
      .catch(() => { if (alive) setData((prev) => ({ ...prev, loading: false, error: true })); });
    return () => { alive = false; };
  }, [pipelineId, tick]);

  const reload = () => { setTick((n) => n + 1); onChanged?.(); };

  // "Required from stage" never uses Lost / Next intake / Domestic stages (they never block a lead)
  const stageChoices = useMemo(
    () => data.stages.filter((s) => !EXIT_KINDS.includes(s.kind)).sort((a, b) => (a.order - b.order) || (a.id - b.id)),
    [data.stages]
  );
  const attached = useMemo(() => data.fields.filter((f) => f.source === 'pipeline'), [data.fields]);
  const addable = useMemo(() => {
    const used = new Set(data.fields.map((f) => f.id));
    return data.library.filter((f) => !f.all_pipelines && !f.is_archived && !used.has(f.id));
  }, [data.library, data.fields]);

  const guard = async (action, successMessage) => {
    setBusy(true);
    try {
      await action();
      if (successMessage) toast.success(successMessage);
    } catch (err) {
      toast.error(serverMessage(err, 'That did not work. Please try again.'));
    } finally {
      setBusy(false);
      reload();
    }
  };

  const change = (field, body) => guard(() => pipelineFieldsApi.update(field.link_id, body));

  const move = (attachedIndex, direction) => {
    const ids = attached.map((f) => f.link_id);
    const target = attachedIndex + direction;
    if (target < 0 || target >= ids.length) return;
    [ids[attachedIndex], ids[target]] = [ids[target], ids[attachedIndex]];
    guard(() => pipelineFieldsApi.reorder(pipelineId, ids));
  };

  const remove = async (field) => {
    const ok = await confirmDialog({
      title: 'Remove this field from the pipeline?',
      message: `"${field.label}" will no longer be asked for leads of this pipeline. Answers already typed in are kept, just hidden, and come back if you add the field again.`,
      confirmText: 'Remove',
      danger: true,
    });
    if (ok) guard(() => pipelineFieldsApi.remove(field.link_id), `${field.label} removed from this pipeline`);
  };

  const addExisting = () => {
    if (!pick) return;
    const chosen = data.library.find((f) => String(f.id) === pick);
    setPick('');
    guard(() => pipelineFieldsApi.attach({ pipeline_id: pipelineId, field_id: Number(pick) }), `${chosen?.label || 'Field'} added`);
  };

  if (data.loading) return <p role="status">Loading fields…</p>;
  if (data.error) {
    return (
      <div className="rbac-banner rbac-banner--danger" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <span>The fields could not be loaded. <button type="button" className="btn-text" onClick={reload}>Try again</button></span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <p style={{ color: 'var(--text-secondary)', margin: 0, fontSize: '14px' }}>
        These are the extra details staff fill in for a lead of this pipeline. A field can be required straight away, or only
        from a stage on (for example, the exam score must be known before a lead is called &ldquo;Applied&rdquo;).
      </p>

      {!canManage && (
        <div className="rbac-banner rbac-banner--info" role="note">
          You can see these fields, but you need the &ldquo;custom fields&rdquo; permission to change them.
        </div>
      )}

      {canManage && (
        <div className="glass-card" style={{ padding: '14px 16px', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <label htmlFor="add-library-field" style={smallLabel}>Add a field you already have</label>
            <select id="add-library-field" className="glass-input" value={pick} disabled={busy || addable.length === 0} onChange={(e) => setPick(e.target.value)}>
              <option value="">{addable.length === 0 ? 'No other fields to add' : 'Choose a field…'}</option>
              {addable.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </div>
          <button type="button" className="btn-secondary" disabled={busy || !pick} onClick={addExisting}>Add to this pipeline</button>
          <button type="button" className="btn-primary" style={{ display: 'flex', alignItems: 'center', gap: 8 }} disabled={busy} onClick={() => setCreating(true)}>
            <Plus size={18} aria-hidden="true" /> Create a new field
          </button>
        </div>
      )}

      {data.fields.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: 40 }}>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>This pipeline has no extra fields yet.</p>
        </div>
      ) : (
        <ul aria-label="Fields of this pipeline" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {data.fields.map((f) => (
            <FieldRow
              key={f.id}
              field={f}
              attachedCount={attached.length}
              attachedIndex={attached.findIndex((a) => a.id === f.id)}
              stages={stageChoices}
              canManage={canManage}
              busy={busy}
              onChange={change}
              onMove={move}
              onRemove={remove}
            />
          ))}
        </ul>
      )}

      {creating && (
        <NewFieldDialog
          pipelineId={pipelineId}
          stages={stageChoices}
          onClose={() => setCreating(false)}
          onCreated={(label) => { setCreating(false); toast.success(`${label} added to this pipeline`); reload(); }}
        />
      )}
    </div>
  );
};

export default PipelineFieldsTab;
