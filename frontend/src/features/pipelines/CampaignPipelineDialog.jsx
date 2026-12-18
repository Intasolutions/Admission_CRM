import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { campaignsApi, pipelinesApi, serverMessage } from '../../api/pipelines';
import Dialog from '../../components/ui/Dialog';
import PipelineSelect from './PipelineSelect';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const noteStyle = { margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)', lineHeight: 1.45 };

/** What would happen, in plain words (the answer of change_pipeline with dry_run). */
const Preview = ({ preview }) => {
  const {
    will_move: willMove, moves, stay_converted: stayConverted, already_there: alreadyThere,
    leads_with_hidden_details: hidden, sent_to_first_stage: toFirst, first_stage_name: firstStage, from_pipeline_name: fromName,
  } = preview;
  return (
    <section aria-label="What will happen" style={{ marginTop: 14 }}>
      <p style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>
        {willMove > 0 ? `${plural(willMove, 'lead', 'leads')} will move` : 'No leads need to move'}
      </p>
      {moves.length > 0 && (
        <div className="table-container" style={{ marginTop: 10 }}>
          <table className="data-table" style={{ minWidth: 380 }} aria-label="Where the leads go">
            <thead><tr><th>Now in stage</th><th>Will be in stage</th><th>Leads</th></tr></thead>
            <tbody>
              {moves.map((m, i) => (
                <tr key={`${m.from_pipeline}-${m.from_stage}-${i}`}>
                  <td>
                    {m.from_stage}
                    {m.from_pipeline && m.from_pipeline !== fromName && <span style={{ display: 'block', fontSize: 11, color: 'var(--text-secondary)' }}>in {m.from_pipeline}</span>}
                  </td>
                  <td>
                    {m.matched ? m.to_stage : <span style={{ color: 'var(--warning-text)', fontWeight: 600 }}>goes to {m.to_stage || firstStage}</span>}
                  </td>
                  <td>{m.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {toFirst > 0 && firstStage && (
          <li style={noteStyle}>{plural(toFirst, 'lead has', 'leads have')} no stage with the same name, so {toFirst === 1 ? 'it goes' : 'they go'} to {firstStage}.</li>
        )}
        {stayConverted > 0 && (
          <li style={noteStyle}>{plural(stayConverted, 'converted lead', 'converted leads')} will stay where {stayConverted === 1 ? 'it is' : 'they are'} (finished history stays in the old pipeline).</li>
        )}
        {alreadyThere > 0 && (
          <li style={noteStyle}>{plural(alreadyThere, 'lead is', 'leads are')} already in this pipeline.</li>
        )}
        {hidden > 0 && (
          <li style={noteStyle}>{plural(hidden, 'lead has', 'leads have')} details this pipeline does not use (kept, just hidden).</li>
        )}
      </ul>
    </section>
  );
};

/**
 * Admin: connect a campaign to another pipeline and move its leads along.
 * Step 1 shows what WOULD happen (nothing changes), step 2 does it, all or nothing, with a reason on every lead.
 * Props: `campaign`, `initialTarget` (a pipeline id to start on), `onDone(result)`, `onCancel()`.
 */
const CampaignPipelineDialog = ({ campaign, initialTarget = '', onDone, onCancel }) => {
  const [pipelines, setPipelines] = useState([]);
  const [target, setTarget] = useState(initialTarget ? String(initialTarget) : '');
  const [state, setState] = useState({ target: '', preview: null, error: '' });   // the preview that belongs to `target`
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    pipelinesApi.list().then((list) => { if (alive) setPipelines(list); }).catch(() => { if (alive) setPipelines([]); });
    return () => { alive = false; };
  }, []);

  // The pipelines that can be chosen: the active ones, but not the one it already uses (unless leads sit elsewhere)
  const choices = useMemo(() => pipelines.filter((p) => p.is_active
    && (String(p.id) !== String(campaign.default_pipeline_id) || (campaign.mismatched_lead_count || 0) > 0)), [pipelines, campaign]);

  useEffect(() => {
    if (!target) return undefined;
    let alive = true;
    campaignsApi.previewPipelineChange(campaign.id, target)
      .then((preview) => { if (alive) setState({ target, preview, error: '' }); })
      .catch((err) => { if (alive) setState({ target, preview: null, error: serverMessage(err, 'The preview could not be made.') }); });
    return () => { alive = false; };
  }, [campaign.id, target]);

  const loading = Boolean(target) && state.target !== target;
  const preview = !loading && target ? state.preview : null;
  const previewError = !loading && target ? state.error : '';
  const needsReason = Boolean(preview && preview.will_move > 0);
  const nothingToDo = Boolean(preview && String(preview.to_pipeline_id) === String(campaign.default_pipeline_id) && preview.will_move === 0);

  const pick = (value) => { setTarget(value); setError(''); };
  const close = () => { if (!saving) onCancel(); };

  const submit = async (e) => {
    e.preventDefault();
    if (saving || !preview) return;
    if (needsReason && !reason.trim()) { setError('Write why the leads are moving to another pipeline.'); return; }
    setSaving(true);
    setError('');
    try {
      const result = await campaignsApi.changePipeline(campaign.id, target, reason.trim());
      const moved = result?.will_move ?? preview.will_move;
      toast.success(moved > 0
        ? `Campaign and ${plural(moved, 'lead', 'leads')} moved to ${result?.to_pipeline_name || preview.to_pipeline_name}`
        : `Campaign moved to ${result?.to_pipeline_name || preview.to_pipeline_name}`);
      onDone?.(result);
    } catch (err) {
      setError(serverMessage(err, 'The pipeline could not be changed.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={close}
      title="Change pipeline"
      maxWidth={620}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button type="submit" form="campaign-pipeline-form" className="btn-primary" disabled={saving || !preview || nothingToDo}>
            {saving ? 'Moving…' : 'Move campaign and leads'}
          </button>
        </>
      )}
    >
      <form id="campaign-pipeline-form" onSubmit={submit} noValidate>
        <p className="ui-dialog-message">
          <strong>{campaign.name}</strong> uses the pipeline <strong>{campaign.default_pipeline_name}</strong> and has {plural(campaign.lead_count || 0, 'lead', 'leads')}.
          Choose the pipeline it should use from now on. Its leads move along, and you see exactly what happens before anything changes.
        </p>

        <label htmlFor="campaign-pipeline-target" className="ui-label">New pipeline <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span></label>
        <PipelineSelect
          id="campaign-pipeline-target"
          pipelines={choices.map((p) => (String(p.id) === String(campaign.default_pipeline_id) ? { ...p, name: `${p.name} (the pipeline it uses now)` } : p))}
          value={target}
          onChange={pick}
          emptyLabel="Choose a pipeline…"
        />
        {choices.length === 0 && pipelines.length > 0 && (
          <p style={noteStyle}>There is no other active pipeline to move this campaign to.</p>
        )}

        {loading && <p role="status" style={noteStyle}>Checking what would happen…</p>}
        {previewError && <p role="alert" className="ui-field-error">{previewError}</p>}
        {preview && <Preview preview={preview} />}
        {nothingToDo && <p style={noteStyle}>This campaign already uses that pipeline and all its leads are in it.</p>}

        {preview && !nothingToDo && (
          <>
            <label htmlFor="campaign-pipeline-reason" className="ui-label" style={{ marginTop: 14 }}>
              Reason {needsReason && <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span>}
            </label>
            <textarea
              id="campaign-pipeline-reason"
              className="glass-input"
              rows={3}
              style={{ resize: 'vertical' }}
              placeholder={needsReason ? 'Why are these leads moving? It is written to the history of every lead.' : 'Optional: no lead needs to move'}
              value={reason}
              onChange={(e) => { setReason(e.target.value); setError(''); }}
            />
            <p style={noteStyle}>There is no automatic undo. To go back, change the campaign&apos;s pipeline again: stages with the same names put most leads back where they were.</p>
          </>
        )}
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

export default CampaignPipelineDialog;
