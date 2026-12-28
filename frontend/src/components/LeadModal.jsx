import React, { useState, useEffect, useMemo, useRef } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { EXIT_KINDS } from '../constants/stageKinds';
import { useAuth } from '../context/AuthContext';
import Dialog from './ui/Dialog';
import { fetchLostReasons } from '../api/lostReasons';
import { incentivesApi } from '../api/incentives';
import { customFieldErrors, defaultPipelineOf, pipelinesApi } from '../api/pipelines';
import CustomFieldInput from '../features/pipelines/CustomFieldInput';
import PipelineSelect from '../features/pipelines/PipelineSelect';

const EMPTY_FORM = {
  name: '',
  email: '',
  phone: '',
  company: '',
  lead_source: '',
  pipeline_id: '',   // '' = not chosen by hand: the board's pipeline, the campaign's default or the CRM default is used
  stage: '',
  assigned_to: '',
  deal_value: 0,
  lost_reason: '',
  lost_reason_ref: '',
  campaign: '',
  course: '',
  custom_data: {}
};

const labelStyle = { display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' };
const gridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' };

const leadErrorMessage = (err, fallback) => {
  const data = err?.response?.data;
  if (!err?.response) return 'Network error: could not reach the server.';
  if (!data) return fallback;
  if (typeof data === 'string') return data.length > 300 ? fallback : data;
  if (data.detail) return String(data.detail);
  if (data.phone) return Array.isArray(data.phone) ? data.phone[0] : String(data.phone);
  if (data.non_field_errors) return Array.isArray(data.non_field_errors) ? data.non_field_errors[0] : String(data.non_field_errors);
  const parts = Object.entries(data).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${Array.isArray(v) ? v.join(', ') : v}`);
  return parts.length ? parts.join(' | ') : fallback;
};

const byOrderThenId = (a, b) => ((a.order || 0) - (b.order || 0)) || (a.id - b.id);

// Where a new lead starts: the first open stage worked by Sales (or by nobody in particular), else the first stage.
// The server uses the same rule when no stage is sent.
const firstStageOf = (list) => {
  const sorted = [...list].sort(byOrderThenId);
  return sorted.find((s) => s.kind === 'open' && ['sales', 'none'].includes(s.pipeline)) || sorted[0] || null;
};

// Fields in the order of the form, grouped by their section name ('' = the plain "Custom Information" block)
const groupBySection = (fields) => {
  const groups = [];
  fields.forEach((field) => {
    const name = field.section || '';
    let group = groups.find((g) => g.name === name);
    if (!group) { group = { name, fields: [] }; groups.push(group); }
    group.fields.push(field);
  });
  return groups;
};

/**
 * Create / edit lead dialog.
 * Optional props `stages`, `users`, `campaigns`: pass them in to skip the modal's own fetch of that list.
 * A lead WITH a campaign is in its campaign's pipeline (the campaign decides it; only `campaign` is sent).
 * A lead WITHOUT one picks a pipeline by hand, starting at `defaultPipelineId`, else the CRM's default.
 * Extra fields come from the lead's pipeline (GET /pipelines/{id}/fields/). On edit the pipeline is only shown.
 */
const LeadModal = ({
  isOpen,
  onClose,
  onRefresh,
  editLead = null,
  defaultPipelineId = null,
  stages: stagesProp,
  users: usersProp,
  campaigns: campaignsProp,
}) => {
  const { can } = useAuth();
  const canAssign = can('leads.assign');
  const canDealValue = can('leads.edit_deal_value');
  const canChangeCampaign = can('leads.assign');
  // On edit, the stage can only be changed with leads.change_stage; on create the initial stage is part of leads.create
  const canPickStage = !editLead || can('leads.change_stage');
  // Viewer without leads.view_contact: phone / email arrive masked and must never be sent back
  const contactMasked = Boolean(editLead?.contact_masked);
  const [fetchedStages, setFetchedStages] = useState([]);
  const [fetchedUsers, setFetchedUsers] = useState([]);
  const [fetchedCampaigns, setFetchedCampaigns] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [fieldsState, setFieldsState] = useState({ pipelineId: null, list: [] });
  const [fieldErrors, setFieldErrors] = useState({});
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [phoneDuplicateError, setPhoneDuplicateError] = useState(null);
  const [isCheckingPhone, setIsCheckingPhone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lostReasons, setLostReasons] = useState([]);
  const [courses, setCourses] = useState([]);
  const formRef = useRef(null);

  const allStages = stagesProp ?? fetchedStages;
  const users = usersProp ?? fetchedUsers;
  const campaigns = campaignsProp ?? fetchedCampaigns;

  const hasStagesProp = stagesProp !== undefined;
  const hasUsersProp = usersProp !== undefined;
  const hasCampaignsProp = campaignsProp !== undefined;

  useEffect(() => {
    if (!isOpen) return;
    fetchLostReasons().then(setLostReasons).catch(() => setLostReasons([]));
    incentivesApi.courses().then(setCourses).catch(() => setCourses([]));
  }, [isOpen]);

  // Fetch only the option lists the parent did not provide
  useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    const jobs = [];
    jobs.push(pipelinesApi.list().then(list => !cancelled && setPipelines(list)));
    if (!hasStagesProp) jobs.push(api.get('stages/').then(r => !cancelled && setFetchedStages(asList(r.data))));
    if (!hasUsersProp && canAssign) jobs.push(api.get('users/').then(r => !cancelled && setFetchedUsers(asList(r.data))));
    if (!hasCampaignsProp) jobs.push(api.get('campaigns/').then(r => !cancelled && setFetchedCampaigns(asList(r.data))));
    Promise.allSettled(jobs).then(results => {
      if (!cancelled && results.some(r => r.status === 'rejected')) {
        toast.error('Some form options could not be loaded.');
      }
    });
    return () => { cancelled = true; };
  }, [isOpen, hasStagesProp, hasUsersProp, hasCampaignsProp, canAssign]);

  // (Re)initialise the form each time the dialog opens or a different lead is edited.
  // Keyed on the lead id, not the object, so a parent re-render does not wipe the user's edits.
  const editLeadRef = useRef(editLead);
  editLeadRef.current = editLead;
  const editLeadId = editLead?.id ?? null;
  useEffect(() => {
    if (!isOpen) return;
    const lead = editLeadRef.current;
    setPhoneDuplicateError(null);
    setFieldErrors({});
    if (lead) {
      const customDataMap = {};
      (lead.custom_values || []).forEach(cv => { customDataMap[cv.field] = cv.value; });
      setFormData({
        name: lead.name || '',
        email: lead.email || '',
        phone: lead.phone || '',
        company: lead.company || '',
        lead_source: lead.lead_source || '',
        pipeline_id: lead.pipeline_id ? String(lead.pipeline_id) : '',
        stage: lead.stage || '',
        assigned_to: lead.assigned_to || '',
        deal_value: lead.deal_value || 0,
        lost_reason: lead.lost_reason || '',
        lost_reason_ref: lead.lost_reason_ref || '',
        campaign: lead.campaign || '',
        course: lead.course || '',
        custom_data: customDataMap
      });
    } else {
      setFormData(EMPTY_FORM);
    }
  }, [isOpen, editLeadId]);

  // Which pipeline the lead is in: the lead's own (edit), else the chosen campaign's, else the one picked by hand, else
  // the board's pipeline, else the CRM default. Archived pipelines are never chosen for you.
  const activePipelines = useMemo(() => pipelines.filter(p => p.is_active), [pipelines]);
  const chosenCampaign = useMemo(
    () => campaigns.find(c => String(c.id) === String(formData.campaign)) || null,
    [campaigns, formData.campaign]
  );
  const campaignPipelineId = chosenCampaign?.default_pipeline_id ? String(chosenCampaign.default_pipeline_id) : '';
  const pipelineId = useMemo(() => {
    if (editLead) return editLead.pipeline_id ? String(editLead.pipeline_id) : '';
    if (campaignPipelineId) return campaignPipelineId;
    if (formData.pipeline_id) return String(formData.pipeline_id);
    const usable = (id) => (id && activePipelines.some(p => String(p.id) === String(id)) ? String(id) : '');
    return usable(defaultPipelineId) || String(defaultPipelineOf(activePipelines)?.id || '');
  }, [editLead, campaignPipelineId, formData.pipeline_id, defaultPipelineId, activePipelines]);

  // Only this pipeline's stages are offered; the stage follows the pipeline
  const stages = useMemo(
    () => (pipelineId ? allStages.filter(s => String(s.pipeline_id) === pipelineId) : allStages),
    [allStages, pipelineId]
  );
  const stageId = useMemo(() => {
    if (formData.stage && stages.some(s => String(s.id) === String(formData.stage))) return formData.stage;
    return editLead ? formData.stage : (firstStageOf(stages)?.id ?? '');
  }, [formData.stage, stages, editLead]);

  // The extra fields of this lead's pipeline (reloaded when the pipeline changes)
  useEffect(() => {
    if (!isOpen || !pipelineId) return undefined;
    let cancelled = false;
    pipelinesApi.fields(pipelineId)
      .then(list => { if (!cancelled) setFieldsState({ pipelineId, list }); })
      .catch(() => {
        if (cancelled) return;
        setFieldsState({ pipelineId, list: [] });
        toast.error('The extra fields for this pipeline could not be loaded.');
      });
    return () => { cancelled = true; };
  }, [isOpen, pipelineId]);
  const customFields = useMemo(
    () => (fieldsState.pipelineId === pipelineId ? fieldsState.list : []),
    [fieldsState, pipelineId]
  );
  const fieldGroups = useMemo(() => groupBySection(customFields), [customFields]);

  // Debounced duplicate-phone check
  useEffect(() => {
    if (!isOpen || contactMasked) return undefined;
    const rawPhone = formData.phone?.trim();
    if (!rawPhone || rawPhone.length < 5) {
      setPhoneDuplicateError(null);
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        setIsCheckingPhone(true);
        const res = await api.get('leads/check_phone/', {
          params: { phone: rawPhone, lead_id: editLeadId ?? undefined }
        });
        if (cancelled) return;
        if (res.data?.is_duplicate) {
          const leadInfo = res.data.lead;
          const assignedText = leadInfo.assigned_to ? ` (Assigned to: ${leadInfo.assigned_to})` : '';
          setPhoneDuplicateError(`Mobile number already exists for "${leadInfo.name}"${assignedText}. Duplicate mobile numbers are not allowed.`);
        } else {
          setPhoneDuplicateError(null);
        }
      } catch {
        // non-blocking: the server validates again on save
      } finally {
        if (!cancelled) setIsCheckingPhone(false);
      }
    }, 350);

    return () => { cancelled = true; clearTimeout(timer); };
  }, [isOpen, formData.phone, editLeadId, contactMasked]);

  const handleClose = () => {
    if (saving) return;
    onClose();
  };

  // A field's shown value: what was typed, else the lead's own, else the default (new leads only)
  const customValue = (field) => {
    const typed = formData.custom_data[field.id];
    if (typed !== undefined) return typed;
    return editLead ? '' : (field.default_value ?? '');
  };

  const selectedStage = stages.find(s => String(s.id) === String(stageId));
  const isExitStage = Boolean(selectedStage && EXIT_KINDS.includes(selectedStage.kind));
  const isLostStage = Boolean(selectedStage && selectedStage.kind === 'lost');
  const reasonRequired = Boolean(selectedStage?.reason_required);
  const stageChanges = Boolean(editLead && selectedStage && String(editLead.stage || '') !== String(selectedStage.id));
  // A reason belongs to one move: picking another stage starts empty, going back restores what the lead had
  const pickStage = (value) => {
    const same = String(value) === String(editLead?.stage || '');
    setFormData(prev => ({
      ...prev, stage: value, stage_note: '',
      lost_reason: same ? editLead?.lost_reason || '' : '', lost_reason_ref: same ? editLead?.lost_reason_ref || '' : '',
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (phoneDuplicateError) {
      toast.error(phoneDuplicateError);
      return;
    }
    setSaving(true);
    setFieldErrors({});
    try {
      // Clean up empty strings for IDs so Django doesn't error
      const submissionData = {
        ...formData,
        stage: stageId === "" ? null : stageId,
        assigned_to: formData.assigned_to === "" ? null : formData.assigned_to,
        campaign: formData.campaign === "" ? null : formData.campaign,
        course: formData.course === "" ? null : formData.course,
        lost_reason_ref: formData.lost_reason_ref === "" ? null : formData.lost_reason_ref
      };
      // Extra fields: only this pipeline's own. On edit only what changed (so an old lead that lacks a newly
      // required field is not blocked by an unrelated edit); on create everything that has a value.
      const original = {};
      (editLead?.custom_values || []).forEach(cv => { original[cv.field] = cv.value; });
      const custom = {};
      customFields.forEach(field => {
        const value = customValue(field);
        if (editLead ? String(value) !== String(original[field.id] ?? '') : String(value) !== '') custom[field.id] = value;
      });
      submissionData.custom_data = custom;
      // Only send what this user may change; never send masked contact values back
      if (contactMasked) { delete submissionData.phone; delete submissionData.email; }
      if (!canAssign) delete submissionData.assigned_to;
      if (!canDealValue) delete submissionData.deal_value;
      if (!canChangeCampaign) delete submissionData.campaign;
      // A campaign that did not change is not sent again (an older lead may sit in another pipeline than its campaign)
      if (editLead && String(editLead.campaign || '') === String(submissionData.campaign || '')) delete submissionData.campaign;
      // A lead keeps its pipeline: it is chosen when the lead is created and never sent again. A lead with a campaign
      // follows the campaign's pipeline, so only the campaign is sent.
      if (editLead || !pipelineId || submissionData.campaign) delete submissionData.pipeline_id;
      else submissionData.pipeline_id = Number(pipelineId);
      if (!canPickStage) delete submissionData.stage;
      if (!stageChanges || isExitStage) delete submissionData.stage_note;
      if (!isExitStage) { delete submissionData.lost_reason; delete submissionData.lost_reason_ref; }
      else if (isLostStage && lostReasons.length && (reasonRequired || submissionData.lost_reason_ref)) {
        if (!submissionData.lost_reason_ref) { toast.error('Choose a reason from the list.'); setSaving(false); return; }
        // the server builds the stored reason from the list item + note
        if (editLead && String(editLead.lost_reason_ref || '') === String(submissionData.lost_reason_ref)) delete submissionData.lost_reason;
      } else { delete submissionData.lost_reason_ref; }

      if (editLead) {
        await api.patch(`leads/${editLead.id}/`, submissionData);
        toast.success('Lead updated successfully!');
      } else {
        await api.post('leads/', submissionData);
        toast.success('Lead created successfully!');
      }
      setSaving(false);
      onRefresh?.();
      onClose();
    } catch (err) {
      setSaving(false);
      const perField = customFieldErrors(err);
      if (Object.keys(perField).length) {
        // Each message is shown under its own field; jump to the first one
        setFieldErrors(perField);
        toast.error('Please check the highlighted fields.');
        const firstId = Object.keys(perField)[0];
        requestAnimationFrame(() => formRef.current?.querySelector(`#lead-cf-${firstId}`)?.focus());
      } else {
        toast.error(leadErrorMessage(err, editLead ? 'Failed to update lead' : 'Failed to create lead'));
      }
    }
  };

  const setField = (key, value) => setFormData(prev => ({ ...prev, [key]: value }));
  const setCustom = (fieldId, value) => {
    setFormData(prev => ({ ...prev, custom_data: { ...prev.custom_data, [fieldId]: value } }));
    setFieldErrors(prev => {
      if (!prev[fieldId]) return prev;
      const next = { ...prev };
      delete next[fieldId];
      return next;
    });
  };
  // Picking another pipeline by hand: the stage starts again from that pipeline's first stage
  const pickPipeline = (value) => setFormData(prev => ({ ...prev, pipeline_id: value, stage: '' }));
  // Picking a campaign: its pipeline decides the stages and the fields, so a pipeline picked by hand is dropped
  const pickCampaign = (value) => setFormData(prev => ({ ...prev, campaign: value, pipeline_id: '' }));
  // On edit a lead may only move to a campaign of ITS pipeline (an Admin moves it to another one from the lead page)
  const campaignOtherPipeline = (c) => Boolean(editLead && String(c.id) !== String(editLead.campaign || '')
    && c.default_pipeline_id && String(c.default_pipeline_id) !== String(editLead.pipeline_id));
  // With only one pipeline there is nothing to choose, so the picker stays out of the way
  const showPipelinePicker = pipelines.length > 1;
  const editPipelineName = editLead?.pipeline_name || pipelines.find(p => String(p.id) === pipelineId)?.name || '';
  // With a campaign the pipeline is not a choice: it is the campaign's, shown as plain text
  const pipelineText = (() => {
    if (!formData.campaign) return '';
    if (editLead) {
      return editLead.pipeline_matches_campaign === false && String(editLead.campaign) === String(formData.campaign)
        ? `Pipeline: ${editPipelineName}. Its campaign uses ${editLead.campaign_pipeline_name}; an Admin can fix this on the lead page.`
        : `Pipeline: ${editPipelineName} (set by the campaign)`;
    }
    const name = chosenCampaign?.default_pipeline_name || pipelines.find(p => String(p.id) === campaignPipelineId)?.name;
    return name ? `Pipeline: ${name} (set by the campaign)` : '';
  })();

  return (
    <Dialog
      open={isOpen}
      onClose={handleClose}
      title={editLead ? 'Edit Lead Details' : 'Create New Lead'}
      maxWidth={640}
      closeOnBackdrop={!saving}
      footer={(
        <>
          <button type="button" onClick={handleClose} disabled={saving} className="btn-secondary">Cancel</button>
          <button
            type="submit"
            form="lead-modal-form"
            className="btn-primary"
            disabled={saving || Boolean(phoneDuplicateError)}
            title={phoneDuplicateError || ''}
          >
            {saving ? 'Saving…' : (editLead ? 'Save Changes' : 'Create Lead')}
          </button>
        </>
      )}
    >
      <form id="lead-modal-form" ref={formRef} onSubmit={handleSubmit}>
        <div style={{ marginBottom: '16px' }}>
          <label htmlFor="lead-name" style={labelStyle}>Full Name <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}>*</span></label>
          <input
            id="lead-name"
            required
            autoComplete="name"
            className="glass-input"
            value={formData.name}
            onChange={e => setField('name', e.target.value)}
          />
        </div>

        <div style={{ ...gridStyle, marginBottom: '16px' }}>
          <div>
            <label htmlFor="lead-email" style={labelStyle}>Email</label>
            <input
              id="lead-email"
              type="email"
              autoComplete="email"
              className="glass-input"
              value={formData.email}
              onChange={e => setField('email', e.target.value)}
              readOnly={contactMasked}
              aria-readonly={contactMasked || undefined}
              title={contactMasked ? 'Contact details are hidden for your role' : undefined}
            />
          </div>
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <label htmlFor="lead-phone" style={{ fontSize: '13px', fontWeight: '600' }}>Phone</label>
              {isCheckingPhone && <span aria-live="polite" style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Checking...</span>}
            </div>
            <input
              id="lead-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              className="glass-input"
              value={formData.phone}
              onChange={e => setField('phone', e.target.value)}
              readOnly={contactMasked}
              aria-readonly={contactMasked || undefined}
              title={contactMasked ? 'Contact details are hidden for your role' : undefined}
              placeholder="e.g. 9876543210"
              aria-invalid={phoneDuplicateError ? true : undefined}
              aria-describedby={phoneDuplicateError ? 'lead-phone-error' : undefined}
              style={phoneDuplicateError ? { borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.05)' } : {}}
            />
            {phoneDuplicateError && (
              <p id="lead-phone-error" role="alert" style={{ color: 'var(--danger-text, #dc2626)', fontSize: '12px', marginTop: '5px', fontWeight: '500', lineHeight: '1.3', overflowWrap: 'anywhere' }}>
                {phoneDuplicateError}
              </p>
            )}
          </div>
        </div>

        {contactMasked && (
          <p role="note" style={{ fontSize: '12px', color: 'var(--text-secondary)', margin: '-8px 0 16px' }}>
            Phone and email are hidden for your role and will not be changed.
          </p>
        )}

        <div style={{ marginBottom: '16px' }}>
          <label htmlFor="lead-course" style={labelStyle}>Course</label>
          <input
            id="lead-course"
            className="glass-input"
            value={formData.company}
            onChange={e => setField('company', e.target.value)}
          />
        </div>

        <div style={{ ...gridStyle, marginBottom: '24px' }}>
          <div>
            <label htmlFor="lead-source" style={labelStyle}>Lead Source</label>
            <input
              id="lead-source"
              className="glass-input"
              value={formData.lead_source}
              onChange={e => setField('lead_source', e.target.value)}
            />
          </div>
          {pipelineText && (
            <p id="lead-pipeline" data-testid="lead-pipeline-text" style={{ margin: 0, fontSize: 14, alignSelf: 'end', minHeight: 40, display: 'flex', alignItems: 'center', overflowWrap: 'anywhere' }}>
              {pipelineText}
            </p>
          )}
          {!pipelineText && showPipelinePicker && (
            <div>
              <label htmlFor="lead-pipeline" style={labelStyle}>Pipeline</label>
              {editLead ? (
                <>
                  <select id="lead-pipeline" className="glass-input" value={pipelineId} disabled aria-describedby="lead-pipeline-note">
                    <option value={pipelineId}>{editPipelineName}</option>
                  </select>
                  <p id="lead-pipeline-note" style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                    A lead stays in its pipeline. An Admin can move it from the lead&apos;s page.
                  </p>
                </>
              ) : (
                <PipelineSelect id="lead-pipeline" pipelines={pipelines} onlyActive value={pipelineId} onChange={pickPipeline} />
              )}
            </div>
          )}
          <div>
            <label htmlFor="lead-stage" style={labelStyle}>{editLead ? 'Stage' : 'Initial Stage'}</label>
            <select
              id="lead-stage"
              className="glass-input"
              value={stageId}
              onChange={e => pickStage(e.target.value)}
              disabled={!canPickStage}
              title={!canPickStage ? 'You do not have permission to change the stage' : undefined}
            >
              {stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="lead-assignee" style={labelStyle}>Assigned To</label>
            <select
              id="lead-assignee"
              className="glass-input"
              value={formData.assigned_to}
              onChange={e => setField('assigned_to', e.target.value)}
              disabled={!canAssign}
              title={!canAssign ? 'You do not have permission to assign leads' : undefined}
            >
              <option value="">-- Unassigned --</option>
              {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
              {!canAssign && editLead?.assigned_to && !users.some(u => String(u.id) === String(editLead.assigned_to)) && (
                <option value={editLead.assigned_to}>{editLead.assigned_to_name || 'Current owner'}</option>
              )}
            </select>
          </div>
          <div>
            <label htmlFor="lead-deal-value" style={labelStyle}>Deal Value (INR)</label>
            <input
              id="lead-deal-value"
              type="number"
              min="0"
              className="glass-input"
              value={formData.deal_value}
              onChange={e => setField('deal_value', e.target.value)}
              disabled={!canDealValue}
              title={!canDealValue ? 'You do not have permission to edit the deal value' : undefined}
            />
          </div>
          <div>
            <label htmlFor="lead-campaign" style={labelStyle}>Campaign</label>
            <select
              id="lead-campaign"
              className="glass-input"
              value={formData.campaign}
              onChange={e => pickCampaign(e.target.value)}
              disabled={!canChangeCampaign}
              title={!canChangeCampaign ? 'You do not have permission to change the campaign' : undefined}
              aria-describedby={editLead ? 'lead-campaign-note' : undefined}
            >
              <option value="">-- No Campaign --</option>
              {campaigns.map(c => {
                const blocked = campaignOtherPipeline(c);
                return <option key={c.id} value={c.id} disabled={blocked}>{c.name}{blocked ? ' (other pipeline)' : ''}</option>;
              })}
            </select>
            {editLead && canChangeCampaign && (
              <p id="lead-campaign-note" style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px' }}>
                To move a lead to a campaign of another pipeline, an Admin uses &quot;Move to another campaign&quot; on the lead page.
              </p>
            )}
          </div>
          {courses.length > 0 && (
            <div>
              <label htmlFor="lead-course-pick" style={labelStyle}>Course (for commission)</label>
              <select id="lead-course-pick" className="glass-input" value={formData.course} onChange={e => setField('course', e.target.value)}>
                <option value="">-- Not chosen --</option>
                {courses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
        </div>

        {stageChanges && !isExitStage && (
          <div style={{ marginBottom: '16px' }}>
            <label htmlFor="lead-stage-note" style={labelStyle}>
              {reasonRequired ? 'Reason for the stage change' : 'Note about the stage change (optional)'}
              {reasonRequired && <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}> *</span>}
            </label>
            <textarea id="lead-stage-note" required={reasonRequired} className="glass-input" style={{ minHeight: '80px', width: '100%', resize: 'vertical' }}
              value={formData.stage_note || ''} onChange={e => setField('stage_note', e.target.value)} />
          </div>
        )}

        {isExitStage && (
          <div style={{ marginBottom: '16px' }}>
            {isLostStage && lostReasons.length > 0 && (
              <>
                <label htmlFor="lead-lost-reason-ref" style={labelStyle}>Lost reason{reasonRequired && <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}> *</span>}</label>
                <select
                  id="lead-lost-reason-ref"
                  required={reasonRequired}
                  className="glass-input"
                  style={{ width: '100%', marginBottom: '10px' }}
                  value={formData.lost_reason_ref}
                  onChange={e => setField('lost_reason_ref', e.target.value)}
                >
                  <option value="">Choose a reason…</option>
                  {lostReasons.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </>
            )}
            <label htmlFor="lead-lost-reason" style={labelStyle}>
              {isLostStage && lostReasons.length > 0 ? 'Note' : 'Status Reason'}{reasonRequired && !(isLostStage && lostReasons.length > 0) && <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}> *</span>}
            </label>
            <textarea
              id="lead-lost-reason"
              required={reasonRequired && !(isLostStage && lostReasons.length > 0)}
              className="glass-input"
              style={{ minHeight: '80px', width: '100%', resize: 'vertical' }}
              value={formData.lost_reason}
              onChange={e => setField('lost_reason', e.target.value)}
              placeholder={isLostStage && lostReasons.length > 0 ? 'Details (required for "Other")' : 'Reason for moving to this stage...'}
            />
          </div>
        )}

        {fieldGroups.map(group => (
          <fieldset key={group.name || 'custom-information'} style={{ marginBottom: '8px', border: 'none', borderTop: '1px solid var(--border-color)', padding: '16px 0 0', minWidth: 0 }}>
            <legend style={{ fontSize: '12px', color: 'var(--text-secondary)', textTransform: 'uppercase', padding: '0 8px 0 0' }}>{group.name || 'Custom Information'}</legend>
            <div style={gridStyle}>
              {group.fields.map(field => (
                <CustomFieldInput
                  key={field.id}
                  field={field}
                  value={customValue(field)}
                  error={fieldErrors[field.id]}
                  onChange={value => setCustom(field.id, value)}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </form>
    </Dialog>
  );
};

export default LeadModal;
