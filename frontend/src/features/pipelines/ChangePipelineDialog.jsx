import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../api/client';
import { apiErrorMessage } from '../../api/errors';
import { pipelinesApi } from '../../api/pipelines';
import Dialog from '../../components/ui/Dialog';
import PipelineSelect from './PipelineSelect';

// The server's own sentence, without the field name in front of it ("Write why this lead is moving ...")
const serverSentence = (err) => {
  const data = err?.response?.data;
  if (data && typeof data === 'object' && !Array.isArray(data) && !data.detail && !data.non_field_errors) {
    const first = Object.values(data)[0];
    const text = Array.isArray(first) ? first[0] : first;
    if (typeof text === 'string' && text) return text;
  }
  return apiErrorMessage(err, 'The lead could not be moved.');
};

/**
 * Admin-only: move a lead to another pipeline. Asks for the new pipeline, where the lead should land (optional,
 * only open stages are offered) and why. Everything else is checked by the server and its message is shown here.
 */
const ChangePipelineDialog = ({ open, lead, onClose, onDone }) => {
  const [pipelines, setPipelines] = useState([]);
  const [target, setTarget] = useState('');
  const [stagesState, setStagesState] = useState({ pipelineId: null, list: [] });
  const [stageId, setStageId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    pipelinesApi.list().then((list) => { if (alive) setPipelines(list); }).catch(() => { if (alive) setPipelines([]); });
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open || !target) return undefined;
    let alive = true;
    pipelinesApi.stages(target)
      .then((list) => { if (alive) setStagesState({ pipelineId: target, list }); })
      .catch(() => { if (alive) setStagesState({ pipelineId: target, list: [] }); });
    return () => { alive = false; };
  }, [open, target]);

  // Only active pipelines other than the lead's own can be chosen
  const choices = useMemo(() => pipelines.filter((p) => p.is_active && String(p.id) !== String(lead?.pipeline_id)), [pipelines, lead]);
  // Only open stages: converted, hand-off and Lost stages are reached the normal way
  const landing = useMemo(
    () => (stagesState.pipelineId === target ? stagesState.list : []).filter((s) => s.kind === 'open').sort((a, b) => (a.order - b.order) || (a.id - b.id)),
    [stagesState, target]
  );

  const pickTarget = (value) => { setTarget(value); setStageId(''); setError(''); };
  const close = () => { if (!saving) onClose(); };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!target) { setError('Choose the pipeline to move this lead to.'); return; }
    if (!reason.trim()) { setError('Write why this lead is moving to another pipeline.'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { pipeline_id: Number(target), reason: reason.trim() };
      if (stageId) body.stage = Number(stageId);
      const res = await api.post(`leads/${lead.id}/change_pipeline/`, body);
      const missing = res.data?.missing_required || [];
      toast.success(
        missing.length
          ? `Moved to ${res.data.pipeline_name}. Still to fill in: ${missing.map((m) => m.label).join(', ')}.`
          : `Moved to ${res.data?.pipeline_name || 'the new pipeline'}`,
        { duration: missing.length ? 8000 : 4000 }
      );
      onDone?.(res.data);
    } catch (err) {
      setError(serverSentence(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Change pipeline"
      maxWidth={520}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button type="submit" form="change-pipeline-form" className="btn-primary" disabled={saving}>{saving ? 'Moving…' : 'Move lead'}</button>
        </>
      )}
    >
      <form id="change-pipeline-form" onSubmit={submit} noValidate>
        <p className="ui-dialog-message">
          {lead?.name} is in <strong>{lead?.pipeline_name}</strong>. Moving it keeps everything that was entered, but the lead
          lands in a stage of the new pipeline. The move and your reason are written to the lead&apos;s history.
        </p>

        <label htmlFor="change-pipeline-target" className="ui-label">Move to pipeline <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span></label>
        <PipelineSelect
          id="change-pipeline-target"
          pipelines={choices}
          value={target}
          onChange={pickTarget}
          emptyLabel="Choose a pipeline…"
        />
        {choices.length === 0 && (
          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: 6 }}>There is no other active pipeline to move this lead to.</p>
        )}

        <label htmlFor="change-pipeline-stage" className="ui-label" style={{ marginTop: 12 }}>Where should it land?</label>
        <select
          id="change-pipeline-stage"
          className="glass-input"
          value={stageId}
          onChange={(e) => setStageId(e.target.value)}
          disabled={!target}
        >
          <option value="">The first stage of the new pipeline</option>
          {landing.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>

        <label htmlFor="change-pipeline-reason" className="ui-label" style={{ marginTop: 12 }}>
          Why is it moving? <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span>
        </label>
        <textarea
          id="change-pipeline-reason"
          className="glass-input"
          rows={3}
          style={{ resize: 'vertical' }}
          value={reason}
          onChange={(e) => { setReason(e.target.value); setError(''); }}
        />
        {error && <p role="alert" className="ui-field-error">{error}</p>}
      </form>
    </Dialog>
  );
};

export default ChangePipelineDialog;
