import React, { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { campaignsApi, moveLeadToCampaign, pipelinesApi, serverMessage } from '../../api/pipelines';
import Dialog from '../../components/ui/Dialog';

/**
 * Admin: move a lead to another campaign. The lead goes into that campaign's pipeline too (a lead always follows its
 * campaign's pipeline), so the person says why, and may choose the stage it lands on when the pipeline is different.
 */
const MoveCampaignDialog = ({ open, lead, onClose, onDone }) => {
  const [campaigns, setCampaigns] = useState([]);
  const [target, setTarget] = useState('');
  const [stagesState, setStagesState] = useState({ pipelineId: null, list: [] });
  const [stageId, setStageId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    campaignsApi.list().then((list) => { if (alive) setCampaigns(list); }).catch(() => { if (alive) setCampaigns([]); });
    return () => { alive = false; };
  }, [open]);

  const choices = useMemo(() => campaigns.filter((c) => String(c.id) !== String(lead?.campaign)), [campaigns, lead]);
  const chosen = campaigns.find((c) => String(c.id) === String(target)) || null;
  const targetPipelineId = chosen?.default_pipeline_id ? String(chosen.default_pipeline_id) : '';
  const changesPipeline = Boolean(targetPipelineId) && targetPipelineId !== String(lead?.pipeline_id);

  useEffect(() => {
    if (!open || !changesPipeline) return undefined;
    let alive = true;
    pipelinesApi.stages(targetPipelineId)
      .then((list) => { if (alive) setStagesState({ pipelineId: targetPipelineId, list }); })
      .catch(() => { if (alive) setStagesState({ pipelineId: targetPipelineId, list: [] }); });
    return () => { alive = false; };
  }, [open, changesPipeline, targetPipelineId]);

  // Only open stages: converted, hand-off and Lost stages are reached the normal way
  const landing = useMemo(
    () => (changesPipeline && stagesState.pipelineId === targetPipelineId ? stagesState.list : [])
      .filter((s) => s.kind === 'open').sort((a, b) => (a.order - b.order) || (a.id - b.id)),
    [stagesState, targetPipelineId, changesPipeline]
  );

  const pickTarget = (value) => { setTarget(value); setStageId(''); setError(''); };
  const close = () => { if (!saving) onClose(); };

  const submit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (!target) { setError('Choose the campaign to move this lead to.'); return; }
    if (!reason.trim()) { setError('Write why this lead is moving to another campaign.'); return; }
    setSaving(true);
    setError('');
    try {
      const body = { campaign_id: Number(target), reason: reason.trim() };
      if (changesPipeline && stageId) body.stage = Number(stageId);
      const moved = await moveLeadToCampaign(lead.id, body);
      toast.success(`Moved to ${chosen?.name || 'the new campaign'}${moved?.pipeline_name ? ` (${moved.pipeline_name})` : ''}`);
      onDone?.(moved);
    } catch (err) {
      setError(serverMessage(err, 'The lead could not be moved.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Move to another campaign"
      maxWidth={520}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={close} disabled={saving}>Cancel</button>
          <button type="submit" form="move-campaign-form" className="btn-primary" disabled={saving}>{saving ? 'Moving…' : 'Move lead'}</button>
        </>
      )}
    >
      <form id="move-campaign-form" onSubmit={submit} noValidate>
        <p className="ui-dialog-message">
          {lead?.name} is in the campaign <strong>{lead?.campaign_name || 'none'}</strong> and the pipeline <strong>{lead?.pipeline_name}</strong>.
          A lead always follows its campaign&apos;s pipeline, so moving it to another campaign can also move it to that
          campaign&apos;s pipeline. Everything that was entered is kept. The move and your reason are written to the lead&apos;s history.
        </p>

        <label htmlFor="move-campaign-target" className="ui-label">Move to campaign <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span></label>
        <select id="move-campaign-target" className="glass-input" value={target} onChange={(e) => pickTarget(e.target.value)}>
          <option value="">Choose a campaign…</option>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>{c.name} - Pipeline: {c.default_pipeline_name || 'none'}</option>
          ))}
        </select>
        {campaigns.length > 0 && choices.length === 0 && (
          <p style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 6 }}>There is no other campaign to move this lead to.</p>
        )}

        {changesPipeline && (
          <>
            <label htmlFor="move-campaign-stage" className="ui-label" style={{ marginTop: 12 }}>Where should it land in {chosen?.default_pipeline_name}?</label>
            <select id="move-campaign-stage" className="glass-input" value={stageId} onChange={(e) => setStageId(e.target.value)}>
              <option value="">The stage with the same name, else the first stage</option>
              {landing.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </>
        )}

        <label htmlFor="move-campaign-reason" className="ui-label" style={{ marginTop: 12 }}>
          Why is it moving? <span aria-hidden="true" style={{ color: 'var(--danger-text)' }}>*</span>
        </label>
        <textarea
          id="move-campaign-reason"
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

export default MoveCampaignDialog;
