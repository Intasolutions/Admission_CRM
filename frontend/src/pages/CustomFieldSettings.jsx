import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Pencil, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { FIELD_TYPE_LABELS, customFieldsApi, pipelineFieldsApi, serverMessage } from '../api/pipelines';
import { useAuth } from '../context/AuthContext';
import Dialog from '../components/ui/Dialog';
import { confirmDialog } from '../components/ui/confirm';
import FieldForm from '../features/pipelines/FieldForm';
import usePipelines from '../features/pipelines/usePipelines';
import { EMPTY_FIELD_FORM, fieldBody, formFromField, optionsFromText } from '../features/pipelines/fieldFormState';

const chipStyle = { textTransform: 'none', padding: '2px 10px', fontWeight: 600 };

/**
 * Create or change one field of the library.
 * "All pipelines" fields are on every form. Any other field is attached, one pipeline at a time, in the field-to-pipeline
 * list (`pipeline-fields/`), so choosing pipelines here means attaching / detaching them after the field itself is saved.
 */
const FieldDialog = ({ field, pipelines, onClose, onSaved }) => {
  const editing = Boolean(field);
  const [form, setForm] = useState(() => (editing ? formFromField(field) : EMPTY_FIELD_FORM));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!form.label.trim()) { setError('Give the field a name.'); return; }
    if (form.field_type === 'dropdown' && optionsFromText(form.optionsText).length === 0) { setError('Add at least one choice to a dropdown.'); return; }
    setSaving(true);
    setError('');
    let saved = null;
    try {
      const body = {
        ...fieldBody(form),
        all_pipelines: form.all_pipelines,
        required: form.all_pipelines ? form.required : false,
      };
      if (editing) {
        const wasSpecific = field.all_pipelines === false;
        if (!form.all_pipelines && !wasSpecific) body.pipeline_ids = form.pipelineIds;   // narrowing: the server keeps the pipelines that already hold answers
        saved = await customFieldsApi.update(field.id, body);
      } else {
        saved = await customFieldsApi.create(body);
      }

      let note = '';
      if (!form.all_pipelines) {
        const links = (await pipelineFieldsApi.list()).filter((l) => l.field_id === saved.id);
        const have = new Set(links.map((l) => l.pipeline_id));
        for (const pipelineId of form.pipelineIds) {
          if (!have.has(pipelineId)) await pipelineFieldsApi.attach({ pipeline_id: pipelineId, field_id: saved.id });
        }
        if (editing && field.all_pipelines === false) {
          const drop = links.filter((l) => !form.pipelineIds.includes(l.pipeline_id));
          if (drop.length > 0) {
            const names = drop.map((l) => pipelines.find((p) => p.id === l.pipeline_id)?.name || 'a pipeline').join(', ');
            const ok = field.usage_count > 0
              ? await confirmDialog({
                title: 'Stop using this field in some pipelines?',
                message: `"${form.label.trim()}" will be hidden for leads of: ${names}. The answers already typed in are kept and come back if you add it again.`,
                confirmText: 'Stop using it there',
                danger: true,
              })
              : true;
            if (ok) {
              for (const link of drop) await pipelineFieldsApi.remove(link.id);
            }
          }
        } else if (editing) {
          const extra = links.filter((l) => !form.pipelineIds.includes(l.pipeline_id));
          if (extra.length > 0) {
            note = ` It also stays on ${extra.map((l) => pipelines.find((p) => p.id === l.pipeline_id)?.name || 'another pipeline').join(', ')} because leads there already have answers.`;
          }
        }
      }
      onSaved(`${editing ? 'Field updated.' : 'Field created.'}${note}`);
    } catch (err) {
      const message = serverMessage(err, 'The field could not be saved.');
      if (saved && !editing) {
        // The field exists but a pipeline could not be attached: say so, and show it in the list
        onSaved(`Field created, but not every pipeline could be added: ${message}`, true);
      } else {
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => { if (!saving) onClose(); }}
      title={editing ? 'Edit field' : 'Create a field'}
      maxWidth={580}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="library-field-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save Field'}</button>
        </>
      )}
    >
      <form id="library-field-form" onSubmit={submit} noValidate>
        <FieldForm
          form={form}
          setForm={setForm}
          mode="library"
          pipelines={pipelines}
          typeLocked={editing && field.usage_count > 0}
          idPrefix="cf"
        />
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

const UsedIn = ({ field }) => {
  if (field.all_pipelines) return <span className="badge badge-indigo" style={chipStyle}>All pipelines</span>;
  if (!field.pipelines || field.pipelines.length === 0) {
    return <span style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>Not used by any pipeline yet</span>;
  }
  return (
    <div className="rbac-chip-row">
      {field.pipelines.map((p) => <span key={p.id} className="rbac-chip">{p.name}</span>)}
    </div>
  );
};

/** Settings > Custom Fields: the shared library of lead fields. */
const CustomFieldSettings = () => {
  const { can } = useAuth();
  const canManage = can('settings.custom_fields');
  const { pipelines } = usePipelines();
  const [state, setState] = useState({ loading: true, error: false, fields: [] });
  const [tick, setTick] = useState(0);
  const [showArchived, setShowArchived] = useState(false);
  const [dialog, setDialog] = useState(null);     // { field } while open; field null = new field
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    if (!canManage) return undefined;
    let alive = true;
    customFieldsApi.list()
      .then((fields) => { if (alive) setState({ loading: false, error: false, fields }); })
      .catch(() => { if (alive) setState((prev) => ({ ...prev, loading: false, error: true })); });
    return () => { alive = false; };
  }, [canManage, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const archivedCount = useMemo(() => state.fields.filter((f) => f.is_archived).length, [state.fields]);
  const visible = useMemo(() => state.fields.filter((f) => showArchived || !f.is_archived), [state.fields, showArchived]);

  const run = async (field, action, success) => {
    setBusyId(field.id);
    try {
      await action();
      toast.success(success);
    } catch (err) {
      toast.error(serverMessage(err, 'That did not work. Please try again.'));
    } finally {
      setBusyId(null);
      reload();
    }
  };

  const archive = async (field) => {
    const ok = await confirmDialog({
      title: 'Archive this field?',
      message: `"${field.label}" will disappear from every form. The answers already typed in are kept, and you can bring the field back any time.`,
      confirmText: 'Archive',
      danger: true,
    });
    if (ok) run(field, () => customFieldsApi.update(field.id, { is_archived: true }), `${field.label} archived`);
  };

  const unarchive = (field) => run(field, () => customFieldsApi.update(field.id, { is_archived: false }), `${field.label} is back on the forms`);

  const remove = async (field) => {
    const ok = await confirmDialog({
      title: 'Delete this field?',
      message: `Delete "${field.label}"? No lead has an answer for it, so nothing is lost.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (ok) run(field, () => customFieldsApi.remove(field.id), `${field.label} deleted`);
  };

  if (!canManage) {
    return (
      <div className="page-container">
        <div className="glass-card" role="alert" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <h1 style={{ fontSize: '22px', marginBottom: '8px' }}>No access</h1>
          <p style={{ color: 'var(--text-secondary)' }}>You don't have permission to manage custom fields. Ask an administrator if you need it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="page-header-responsive" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/settings" className="icon-btn" aria-label="Back to settings">
            <ArrowLeft size={20} aria-hidden="true" />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>Custom Fields</h1>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              The shared list of extra lead details. Each field is made once here, then used by all pipelines or only by the ones you choose.
              How strict it is (required, or required from a stage) is set per pipeline under Settings &gt; Pipelines.
            </p>
          </div>
        </div>
        <button type="button" className="btn-primary" style={{ display: 'flex', alignItems: 'center', gap: 8 }} onClick={() => setDialog({ field: null })}>
          <Plus size={20} aria-hidden="true" /> Create Field
        </button>
      </div>

      {archivedCount > 0 && (
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: '14px', marginBottom: 16, cursor: 'pointer' }}>
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} style={{ width: 18, height: 18 }} />
          Show archived fields ({archivedCount})
        </label>
      )}

      {state.loading ? (
        <p role="status">Loading fields…</p>
      ) : state.error ? (
        <div className="rbac-banner rbac-banner--danger" role="alert">
          <span>The fields could not be loaded. <button type="button" className="btn-text" onClick={reload}>Try again</button></span>
        </div>
      ) : visible.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '60px' }}>
          <p style={{ color: 'var(--text-secondary)' }}>No custom fields yet. Add one to capture more lead details.</p>
        </div>
      ) : (
        <div className="glass-card table-container" style={{ padding: 0, overflowX: 'auto' }}>
          <table className="data-table" style={{ minWidth: '720px' }}>
            <thead>
              <tr>
                <th>Field</th>
                <th>Kind</th>
                <th>Used in</th>
                <th>Leads with an answer</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((field) => {
                const busy = busyId === field.id;
                return (
                  <tr key={field.id} style={{ opacity: field.is_archived ? 0.7 : 1 }}>
                    <td>
                      <span style={{ fontWeight: 600 }}>{field.label}</span>
                      {field.is_archived && <span className="badge badge-amber" style={{ ...chipStyle, marginLeft: 8 }}>Archived</span>}
                      {field.unique && <span className="rbac-chip" style={{ marginLeft: 8 }}>No repeats</span>}
                      {field.help_text && <div style={{ color: 'var(--text-secondary)', fontSize: '12px', marginTop: 2 }}>{field.help_text}</div>}
                    </td>
                    <td style={{ fontSize: '13px' }}>{FIELD_TYPE_LABELS[field.field_type] || field.field_type}</td>
                    <td><UsedIn field={field} /></td>
                    <td style={{ fontSize: '13px' }}>
                      {field.usage_count > 0 ? `Used by ${field.usage_count} lead${field.usage_count === 1 ? '' : 's'}` : 'Not used yet'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <button type="button" className="btn-secondary" disabled={busy} aria-label={`Edit ${field.label}`} onClick={() => setDialog({ field })} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Pencil size={14} aria-hidden="true" /> Edit
                        </button>
                        {field.is_archived ? (
                          <button type="button" className="btn-secondary" disabled={busy} aria-label={`Un-archive ${field.label}`} onClick={() => unarchive(field)}>Un-archive</button>
                        ) : (
                          <button type="button" className="btn-secondary" disabled={busy} aria-label={`Archive ${field.label}`} onClick={() => archive(field)}>Archive</button>
                        )}
                        {field.usage_count === 0 && (
                          <button type="button" className="btn-danger" disabled={busy} aria-label={`Delete ${field.label}`} onClick={() => remove(field)}>Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <FieldDialog
          key={dialog.field ? dialog.field.id : 'new'}
          field={dialog.field}
          pipelines={pipelines}
          onClose={() => setDialog(null)}
          onSaved={(message, isWarning) => {
            setDialog(null);
            if (isWarning) toast.error(message, { duration: 8000 });
            else toast.success(message, { duration: 5000 });
            reload();
          }}
        />
      )}
    </div>
  );
};

export default CustomFieldSettings;
