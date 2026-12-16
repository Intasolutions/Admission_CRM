import React, { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';
import Dialog from './ui/Dialog';
import { fetchLostReasons } from '../api/lostReasons';
import { incentivesApi } from '../api/incentives';

const EMPTY_FORM = {
  name: '',
  email: '',
  phone: '',
  company: '',
  lead_source: '',
  stage: '',
  assigned_to: '',
  deal_value: 0,
  lost_reason: '',
  lost_reason_ref: '',
  campaign: '',
  course: '',
  custom_data: {}
};

// Exit stage kinds (spec §7) require a reason. Never inferred from stage names.
const EXIT_KINDS = ['lost', 'next_intake', 'domestic'];

const asList = (data) => (Array.isArray(data) ? data : (data?.results || []));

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

/**
 * Create / edit lead dialog.
 * Optional props `stages`, `users`, `campaigns`, `customFields`: when the parent already has
 * them, pass them in and the modal skips its own fetch for that list (backward compatible:
 * anything not passed is fetched when the modal opens).
 */
const LeadModal = ({
  isOpen,
  onClose,
  onRefresh,
  editLead = null,
  stages: stagesProp,
  users: usersProp,
  campaigns: campaignsProp,
  customFields: customFieldsProp,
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
  const [fetchedCustomFields, setFetchedCustomFields] = useState([]);
  const [formData, setFormData] = useState(EMPTY_FORM);
  const [phoneDuplicateError, setPhoneDuplicateError] = useState(null);
  const [isCheckingPhone, setIsCheckingPhone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [lostReasons, setLostReasons] = useState([]);
  const [courses, setCourses] = useState([]);

  const stages = stagesProp ?? fetchedStages;
  const users = usersProp ?? fetchedUsers;
  const campaigns = campaignsProp ?? fetchedCampaigns;
  const customFields = customFieldsProp ?? fetchedCustomFields;

  const hasStagesProp = stagesProp !== undefined;
  const hasUsersProp = usersProp !== undefined;
  const hasCampaignsProp = campaignsProp !== undefined;
  const hasCustomFieldsProp = customFieldsProp !== undefined;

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
    if (!hasStagesProp) jobs.push(api.get('stages/').then(r => !cancelled && setFetchedStages(asList(r.data))));
    if (!hasUsersProp && canAssign) jobs.push(api.get('users/').then(r => !cancelled && setFetchedUsers(asList(r.data))));
    if (!hasCampaignsProp) jobs.push(api.get('campaigns/').then(r => !cancelled && setFetchedCampaigns(asList(r.data))));
    if (!hasCustomFieldsProp) jobs.push(api.get('custom-fields/').then(r => !cancelled && setFetchedCustomFields(asList(r.data))));
    Promise.allSettled(jobs).then(results => {
      if (!cancelled && results.some(r => r.status === 'rejected')) {
        toast.error('Some form options could not be loaded.');
      }
    });
    return () => { cancelled = true; };
  }, [isOpen, hasStagesProp, hasUsersProp, hasCampaignsProp, hasCustomFieldsProp, canAssign]);

  // (Re)initialise the form each time the dialog opens or a different lead is edited.
  // Keyed on the lead id, not the object, so a parent re-render does not wipe the user's edits.
  const editLeadRef = useRef(editLead);
  editLeadRef.current = editLead;
  const editLeadId = editLead?.id ?? null;
  useEffect(() => {
    if (!isOpen) return;
    const lead = editLeadRef.current;
    setPhoneDuplicateError(null);
    if (lead) {
      const customDataMap = {};
      (lead.custom_values || []).forEach(cv => { customDataMap[cv.field] = cv.value; });
      setFormData({
        name: lead.name || '',
        email: lead.email || '',
        phone: lead.phone || '',
        company: lead.company || '',
        lead_source: lead.lead_source || '',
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

  // Default the stage to the first one once stages are known
  useEffect(() => {
    if (isOpen && stages.length > 0) {
      setFormData(prev => (prev.stage ? prev : { ...prev, stage: stages[0].id }));
    }
  }, [isOpen, stages]);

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

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    if (phoneDuplicateError) {
      toast.error(phoneDuplicateError);
      return;
    }
    setSaving(true);
    try {
      // Clean up empty strings for IDs so Django doesn't error
      const submissionData = {
        ...formData,
        stage: formData.stage === "" ? null : formData.stage,
        assigned_to: formData.assigned_to === "" ? null : formData.assigned_to,
        campaign: formData.campaign === "" ? null : formData.campaign,
        course: formData.course === "" ? null : formData.course,
        lost_reason_ref: formData.lost_reason_ref === "" ? null : formData.lost_reason_ref
      };
      // Only send what this user may change; never send masked contact values back
      if (contactMasked) { delete submissionData.phone; delete submissionData.email; }
      if (!canAssign) delete submissionData.assigned_to;
      if (!canDealValue) delete submissionData.deal_value;
      if (!canChangeCampaign) delete submissionData.campaign;
      if (!canPickStage) delete submissionData.stage;
      if (!isExitStage) { delete submissionData.lost_reason; delete submissionData.lost_reason_ref; }
      else if (isLostStage && lostReasons.length) {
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
      toast.error(leadErrorMessage(err, editLead ? 'Failed to update lead' : 'Failed to create lead'));
    }
  };

  const selectedStage = stages.find(s => String(s.id) === String(formData.stage));
  const isExitStage = Boolean(selectedStage && EXIT_KINDS.includes(selectedStage.kind));
  const isLostStage = Boolean(selectedStage && selectedStage.kind === 'lost');

  const setField = (key, value) => setFormData(prev => ({ ...prev, [key]: value }));
  const setCustom = (fieldId, value) => setFormData(prev => ({ ...prev, custom_data: { ...prev.custom_data, [fieldId]: value } }));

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
      <form id="lead-modal-form" onSubmit={handleSubmit}>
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
          <div>
            <label htmlFor="lead-stage" style={labelStyle}>{editLead ? 'Stage' : 'Initial Stage'}</label>
            <select
              id="lead-stage"
              className="glass-input"
              value={formData.stage}
              onChange={e => setField('stage', e.target.value)}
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
              onChange={e => setField('campaign', e.target.value)}
              disabled={!canChangeCampaign}
              title={!canChangeCampaign ? 'You do not have permission to change the campaign' : undefined}
            >
              <option value="">-- No Campaign --</option>
              {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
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

        {isExitStage && (
          <div style={{ marginBottom: '16px' }}>
            {isLostStage && lostReasons.length > 0 && (
              <>
                <label htmlFor="lead-lost-reason-ref" style={labelStyle}>Lost reason <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}>*</span></label>
                <select
                  id="lead-lost-reason-ref"
                  required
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
              {isLostStage && lostReasons.length > 0 ? 'Note' : 'Status Reason'}{!(isLostStage && lostReasons.length > 0) && <span aria-hidden="true" style={{ color: 'var(--danger-text, #dc2626)' }}> *</span>}
            </label>
            <textarea
              id="lead-lost-reason"
              required={!(isLostStage && lostReasons.length > 0)}
              className="glass-input"
              style={{ minHeight: '80px', width: '100%', resize: 'vertical' }}
              value={formData.lost_reason}
              onChange={e => setField('lost_reason', e.target.value)}
              placeholder={isLostStage && lostReasons.length > 0 ? 'Details (required for "Other")' : 'Reason for moving to this stage...'}
            />
          </div>
        )}

        {customFields.length > 0 && (
          <fieldset style={{ marginBottom: '8px', border: 'none', borderTop: '1px solid var(--border-color)', padding: '16px 0 0', minWidth: 0 }}>
            <legend style={{ fontSize: '12px', color: 'var(--text-secondary)', textTransform: 'uppercase', padding: '0 8px 0 0' }}>Custom Information</legend>
            <div style={gridStyle}>
              {customFields.map(field => (
                <div key={field.id}>
                  <label htmlFor={`lead-cf-${field.id}`} style={labelStyle}>{field.label}</label>
                  {field.field_type === 'dropdown' ? (
                    <select
                      id={`lead-cf-${field.id}`}
                      className="glass-input"
                      value={formData.custom_data[field.id] || ''}
                      onChange={e => setCustom(field.id, e.target.value)}
                    >
                      <option value="">Select...</option>
                      {field.options?.split(',').map(opt => <option key={opt.trim()} value={opt.trim()}>{opt.trim()}</option>)}
                    </select>
                  ) : field.field_type === 'textarea' ? (
                    <textarea
                      id={`lead-cf-${field.id}`}
                      className="glass-input"
                      style={{ minHeight: '72px', resize: 'vertical' }}
                      value={formData.custom_data[field.id] || ''}
                      onChange={e => setCustom(field.id, e.target.value)}
                    />
                  ) : (
                    <input
                      id={`lead-cf-${field.id}`}
                      type={({ number: 'number', currency: 'number', date: 'date', email: 'email', phone: 'tel' })[field.field_type] || 'text'}
                      className="glass-input"
                      value={formData.custom_data[field.id] || ''}
                      onChange={e => setCustom(field.id, e.target.value)}
                    />
                  )}
                </div>
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </Dialog>
  );
};

export default LeadModal;
