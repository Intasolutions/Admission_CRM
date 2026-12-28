import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import Dialog from '../../components/ui/Dialog';
import { serverMessage } from '../../api/pipelines';
import { stageLibraryApi } from '../../api/stageLibrary';
import { FIELD_LABELS, STUDENT_STEP_NAMES } from './stageOptions';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const keyOf = (stageId, field) => `${stageId}:${field}`;

/** How one value is shown ("#ff0000" gets a small swatch, a student step its name, an empty value says so) */
const Value = ({ field, value }) => {
  if (field === 'reason_required') return <span>{value ? 'Yes' : 'No'}</span>;
  if (field === 'color') {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <span aria-hidden="true" style={{ width: 14, height: 14, borderRadius: '50%', background: value, boxShadow: 'inset 0 0 0 1px rgba(15,23,42,.2)' }} />
        {value}
      </span>
    );
  }
  if (field === 'student_step') return <>{value ? `${value}. ${STUDENT_STEP_NAMES[value - 1] || ''}` : 'Automatic'}</>;
  return <>{value === '' || value === null || value === undefined ? <em>(empty)</em> : `“${value}”`}</>;
};

/**
 * Admin: make the pipelines' copies of a library stage match it again.
 * Step 1 (this dialog opens on it) shows every copy that differs and what would change; nothing has changed yet.
 * Step 2 changes only the ticked rows, all or nothing. Never the type, team, order or forecast %.
 * Props: `entry` (the library stage), `onDone(result)`, `onCancel()`.
 */
const UpdatePipelinesDialog = ({ entry, onDone, onCancel }) => {
  const [preview, setPreview] = useState(null);
  const [ticks, setTicks] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    stageLibraryApi.previewUpdate(entry.id)
      .then((data) => {
        if (!alive) return;
        setPreview(data);
        const initial = {};
        data.copies.forEach((row) => row.changes.forEach((c) => { initial[keyOf(row.stage_id, c.field)] = c.default_ticked; }));
        setTicks(initial);
      })
      .catch((err) => { if (alive) setError(serverMessage(err, 'The preview could not be loaded.')); });
    return () => { alive = false; };
  }, [entry.id]);

  const payload = useMemo(() => (preview ? preview.copies
    .map((row) => ({ stage_id: row.stage_id, fields: row.changes.filter((c) => ticks[keyOf(row.stage_id, c.field)]).map((c) => c.field) }))
    .filter((pick) => pick.fields.length > 0) : []), [preview, ticks]);
  const stagesToChange = payload.length;

  const confirm = async () => {
    if (saving || !stagesToChange) return;
    setSaving(true);
    setError('');
    try {
      const result = await stageLibraryApi.applyUpdate(entry.id, payload);
      toast.success(`${plural(result.updated_stages, 'stage', 'stages')} updated`);
      onDone(result);
    } catch (err) {
      setError(serverMessage(err, 'The pipelines could not be updated. Nothing was changed.'));
    } finally {
      setSaving(false);
    }
  };

  const nothing = preview && preview.copies.length === 0;

  return (
    <Dialog
      open
      onClose={() => { if (!saving) onCancel(); }}
      title={`Update pipelines with “${entry.name}”`}
      maxWidth={640}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>{nothing ? 'Close' : 'Cancel'}</button>
          {!nothing && (
            <button type="button" className="btn-primary" onClick={confirm} disabled={saving || !preview || !stagesToChange}>
              {saving ? 'Updating…' : `Update ${plural(stagesToChange, 'stage', 'stages')}`}
            </button>
          )}
        </>
      )}
    >
      {!preview && !error && <p role="status">Checking the pipelines…</p>}
      {nothing && <p role="status" style={{ margin: 0 }}>Every pipeline already matches this library stage. Nothing to update.</p>}
      {preview && !nothing && (
        <>
          <p className="ui-dialog-message" style={{ marginTop: 0 }}>
            These pipelines have their own copy of this stage that looks different. Tick what should follow the library. Nothing changes until you press Update.
            The stage type, team, order and forecast % are never changed here.
          </p>
          <ul aria-label="Pipeline stages that would change" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {preview.copies.map((row) => (
              <li key={row.stage_id} style={{ border: '1px solid var(--border-color)', borderRadius: 10, padding: 12 }}>
                <div style={{ fontWeight: 700 }}>
                  {row.pipeline_name}
                  <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}> · stage “{row.stage_name}” · {plural(row.lead_count, 'lead', 'leads')} in it</span>
                </div>
                <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {row.changes.map((c) => (
                    <li key={c.field}>
                      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 14, cursor: 'pointer' }}>
                        <input
                          type="checkbox" checked={!!ticks[keyOf(row.stage_id, c.field)]} disabled={saving}
                          aria-label={`${FIELD_LABELS[c.field]} in ${row.pipeline_name}`}
                          onChange={(e) => setTicks((t) => ({ ...t, [keyOf(row.stage_id, c.field)]: e.target.checked }))}
                          style={{ width: 18, height: 18, marginTop: 1, accentColor: 'var(--brand-blue)', flexShrink: 0 }}
                        />
                        <span>
                          <strong>{FIELD_LABELS[c.field]}</strong>: <Value field={c.field} value={c.from} /> → <Value field={c.field} value={c.to} />
                          {c.field === 'name' && <span style={{ display: 'block', fontSize: 12, color: 'var(--text-secondary)' }}>Not ticked on its own: a pipeline often renames a stage on purpose.</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: '12px 0 0' }}>
            {plural(preview.stages_to_change, 'stage differs', 'stages differ')}, with {plural(preview.leads_in_those_stages, 'lead', 'leads')} in {preview.stages_to_change === 1 ? 'it' : 'them'}.
            No lead moves; only how the stage looks and reads changes.
          </p>
        </>
      )}
      {error && <p role="alert" className="ui-field-error" style={{ marginTop: 12 }}>{error}</p>}
    </Dialog>
  );
};

export default UpdatePipelinesDialog;
