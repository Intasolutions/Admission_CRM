import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import {
  ArrowLeft, ArrowRight, Mail, Phone, Building, Calendar,
  Clock, Plus, PhoneCall, MailCheck,
  CheckCircle2, AlertCircle, MoreVertical, Database,
  FileText, Trash2, Edit3, User, UserCheck, MessageCircle,
  TrendingUp, Paperclip, Download, X, Sparkles,
  MapPin, GraduationCap
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { CLOSED_KINDS, EXIT_KINDS } from '../constants/stageKinds';
import { DOCUMENT_TYPES, documentTypeLabel } from '../constants/documentTypes';
import { callLine } from '../constants/callDetails';
import { apiErrorMessage } from '../api/errors';
import LeadModal from '../components/LeadModal';
import ChangePipelineDialog from '../features/pipelines/ChangePipelineDialog';
import MoveCampaignDialog from '../features/pipelines/MoveCampaignDialog';
import { moveLeadToCampaign, nextOpenStage, pipelinesApi, serverMessage } from '../api/pipelines';
import Dialog from '../components/ui/Dialog';
import StudentPanel from '../components/StudentPanel';
import EnquiryPanel from '../components/EnquiryPanel';
import AdmissionPanel from '../components/AdmissionPanel';
import { confirmDialog, promptDialog } from '../components/ui/confirm';
import { askExitReason } from '../api/lostReasons';

const LeadDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, can } = useAuth();
  const canEditLead = can('leads.edit');
  const canDeleteLead = can('leads.delete');
  const canAssign = can('leads.assign');
  const canChangeStage = can('leads.change_stage');
  const canSkipStageRules = can('leads.skip_stage_rules');
  const canEditDealValue = can('leads.edit_deal_value');
  const canViewClosed = can('leads.view_closed');
  const canViewActivities = can('activities.view');
  const canCreateActivity = can('activities.create');
  const canDeleteActivity = can('activities.delete');
  const canViewReminders = can('reminders.view');
  const canManageReminders = can('reminders.manage');
  const canViewDocuments = can('documents.view');
  const canUploadDocuments = can('documents.upload');
  const canDeleteDocuments = can('documents.delete');
  const canSeeCertificates = can('documents.view_certificates');
  const canViewCalls = can('calls.view');
  const canViewAudit = can('audit.view');
  const canChangePipeline = can('leads.change_pipeline');
  // The catalog has no audit-delete code; deleting audit history stays superuser-only.
  const canDeleteAudit = Boolean(user?.is_superuser);
  const [lead, setLead] = useState(null);
  const [activities, setActivities] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [activityType, setActivityType] = useState('call');
  const [showOptions, setShowOptions] = useState(false);
  const [stages, setStages] = useState([]);
  const [users, setUsers] = useState([]);
  const [updatingStage, setUpdatingStage] = useState(false);
  const [dealValue, setDealValue] = useState('');
  const [isEditingDealValue, setIsEditingDealValue] = useState(false);
  const [assignedTo, setAssignedTo] = useState('');
  const [isEditingAssignedTo, setIsEditingAssignedTo] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [activeTab, setActiveTab] = useState('activity'); // 'activity' | 'audit' | 'calls'
  const [uploading, setUploading] = useState(false);
  const [documentType, setDocumentType] = useState('proof');   // what the next uploaded file is (the server keeps it with the file)
  const [postingActivity, setPostingActivity] = useState(false);
  const [savingReminder, setSavingReminder] = useState(false);
  const [savingLeadData, setSavingLeadData] = useState(false);
  const [savingDealValue, setSavingDealValue] = useState(false);
  const [savingAssignee, setSavingAssignee] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isPipelineDialogOpen, setIsPipelineDialogOpen] = useState(false);
  const [isMoveCampaignOpen, setIsMoveCampaignOpen] = useState(false);
  const [realigning, setRealigning] = useState(false);
  const [pipelineFields, setPipelineFields] = useState([]);
  const [isDataModalOpen, setIsDataModalOpen] = useState(false);
  const [age, setAge] = useState('');
  const [place, setPlace] = useState('');
  const [qualification, setQualification] = useState('');
  
  // Reminder State
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [editingReminderId, setEditingReminderId] = useState(null);
  const [reminderNote, setReminderNote] = useState('');
  const [reminderDate, setReminderDate] = useState('');
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);

  const timelineItems = useMemo(() => {
    const items = [];
    
    // Add activities
    activities.forEach(act => {
      items.push({
        id: `activity-${act.id}`,
        type: 'activity',
        timestamp: act.timestamp,
        activity_type: act.activity_type,
        note: act.note,
        raw: act
      });
    });
    
    // Add documents
    documents.forEach(doc => {
      const isRecording = (doc.file_name || '').startsWith('[Recording]');
      items.push({
        id: `doc-${doc.id}`,
        type: 'document',
        timestamp: doc.uploaded_at,
        activity_type: isRecording ? 'call' : 'document',
        note: isRecording 
          ? `Uploaded call recording: ${doc.file_name.replace('[Recording]', '').trim()}`
          : `Uploaded document: ${doc.file_name}`,
        file_url: doc.file,
        file_name: doc.file_name,
        file_size: doc.file_size,
        is_recording: isRecording,
        raw: doc
      });
    });
    
    // Sort descending by timestamp
    return items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }, [activities, documents]);

  const callTimelineItems = useMemo(() => {
    const items = [];
    
    // Add VoIP calls
    if (lead?.call_records) {
      lead.call_records.forEach(call => {
        items.push({
          id: `call-${call.id}`,
          type: 'voip',
          timestamp: call.timestamp,
          duration: call.duration,
          recording_url: call.recording_url,
          summary: call.summary,
          raw: call
        });
      });
    }
    
    // Add uploaded call recordings
    documents.filter(doc => (doc.file_name || '').startsWith('[Recording]')).forEach(doc => {
      items.push({
        id: `doc-call-${doc.id}`,
        type: 'uploaded_call',
        timestamp: doc.uploaded_at,
        file_name: doc.file_name.replace('[Recording]', '').trim(),
        file_url: doc.file,
        file_size: doc.file_size,
        raw: doc
      });
    });
    
    // Sort descending by timestamp
    return items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  }, [lead?.call_records, documents]);

  // Track mount state so async work does not update an unmounted page
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    fetchData();
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);


  const fetchData = async () => {
    // allSettled: only the lead itself is critical. A failing side request (documents,
    // audit, users, ...) must not bounce the user off the page.
    // Sections the user has no permission for are not requested (no 403 noise).
    const skipped = Promise.resolve({ data: [] });
    const [leadRes, actRes, remRes, stageRes, auditRes, docRes, usersRes] = await Promise.allSettled([
      api.get(`leads/${id}/`),
      canViewActivities ? api.get(`activities/?lead=${id}`) : skipped,
      canViewReminders ? api.get(`reminders/?lead=${id}`) : skipped,
      api.get('stages/'),
      canViewAudit ? api.get(`leads/${id}/audit_logs/`) : skipped,
      canViewDocuments ? api.get(`documents/?lead=${id}`) : skipped,
      canAssign ? api.get('users/') : skipped
    ]);
    if (!mountedRef.current) return;

    if (leadRes.status === 'rejected') {
      const status = leadRes.reason?.response?.status;
      if (status === 404) {
        toast.error('This lead is no longer accessible or has been hidden.');
        navigate('/leads');
      } else {
        toast.error(apiErrorMessage(leadRes.reason, 'Could not load this lead.'));
      }
      setLoading(false);
      return;
    }

    const leadData = leadRes.value.data;
    setLead(leadData);
    // The extra fields of this lead's pipeline (the "Custom Information" block follows them, in their order)
    if (leadData.pipeline_id) {
      pipelinesApi.fields(leadData.pipeline_id)
        .then((list) => { if (mountedRef.current) setPipelineFields(list); })
        .catch(() => { if (mountedRef.current) setPipelineFields([]); });
    }
    setDealValue(leadData.deal_value || '0.00');
    setAssignedTo(leadData.assigned_to || '');
    setAge(leadData.age || '');
    setPlace(leadData.place || '');
    setQualification(leadData.qualification || '');

    const failed = [];
    const take = (res, label, apply) => {
      if (res.status === 'fulfilled') apply(res.value.data);
      else failed.push(label);
    };
    take(actRes, 'activities', d => setActivities(asList(d).filter(a => String(a.lead) === String(id))));
    take(remRes, 'reminders', d => setReminders(asList(d).filter(r => String(r.lead) === String(id))));
    take(stageRes, 'stages', d => setStages(asList(d)));
    take(auditRes, 'audit trail', d => setAuditLogs(asList(d)));
    take(docRes, 'documents', d => setDocuments(asList(d)));
    take(usersRes, 'users', d => setUsers(asList(d)));
    if (failed.length) {
      toast.error(`Some sections could not be loaded: ${failed.join(', ')}.`, { id: 'lead-partial-load' });
    }
    setLoading(false);
  };

  const hasUploadOrRecordingForCurrentStage = () => {
    if (!lead) return false;
    if (canSkipStageRules) return true; // leads.skip_stage_rules bypasses the evidence rule

    // Find the last "Stage Changed" entry in audit logs
    const lastStageChange = auditLogs?.find(a => a.action === 'Stage Changed');
    const cutoff = lastStageChange ? new Date(lastStageChange.timestamp).getTime() : new Date(lead.created_at).getTime();

    const hasDoc = documents?.some(d => new Date(d.uploaded_at).getTime() >= cutoff);
    // Same rule as the server: only calls with a recording or provider call id count
    const hasCall = lead.call_records?.some(c => (c.recording_url || c.sid) && new Date(c.timestamp).getTime() >= cutoff);

    return hasDoc || hasCall;
  };

  const leadKind = lead?.stage_kind ?? stages.find(s => String(s.id) === String(lead?.stage))?.kind ?? 'open';
  // A lead only ever moves between the stages of its own pipeline
  const pipelineStages = stages.filter(s => String(s.pipeline_id) === String(lead?.pipeline_id));
  const isExitLead = EXIT_KINDS.includes(leadKind);
  const isClosedLead = CLOSED_KINDS.includes(leadKind);
  // Follow-ups are blocked on exit stages unless the user may work closed leads
  const followUpsBlocked = isExitLead && !canViewClosed;
  const canWorkReminders = canManageReminders && !followUpsBlocked;
  const hasAnyWriteAccess = canEditLead || canChangeStage || canCreateActivity || canManageReminders || canUploadDocuments;
  const contactMasked = Boolean(lead?.contact_masked);

  // Returns why a move to targetStage is not allowed, or null when it is.
  const stageMoveBlockedReason = (targetStage) => {
    if (!lead || !targetStage) return null;
    if (!canChangeStage) return 'You do not have permission to change the stage.';
    if (String(targetStage.id) === String(lead.stage)) return null;
    if (!canViewClosed && isClosedLead && targetStage.kind === 'next_intake') {
      return 'Leads in Lost or Next intake stages cannot be moved to Next intake.';
    }
    if (canSkipStageRules) return null;
    if (EXIT_KINDS.includes(targetStage.kind)) return null; // exit stages are always selectable
    const currentStageObj = stages.find(s => String(s.id) === String(lead.stage));
    if (!currentStageObj) return null;
    // Only the next stage of this lead's pipeline (gaps in the numbering do not matter)
    const expected = nextOpenStage(currentStageObj, stages);
    if (!expected || String(targetStage.id) !== String(expected.id)) return 'You can only move to the next stage of this pipeline.';
    return null;
  };
  const isStageUpdateDisabled = (targetStage) => Boolean(stageMoveBlockedReason(targetStage));

  // History tabs: audit needs audit.view, calls needs calls.view
  const visibleTabs = [
    (canViewActivities || canViewDocuments) && { id: 'activity', label: 'Interactions' },
    canViewAudit && { id: 'audit', label: 'Audit' },
    canViewCalls && { id: 'calls', label: 'Calls' },
  ].filter(Boolean);
  const currentTab = visibleTabs.some(t => t.id === activeTab) ? activeTab : visibleTabs[0]?.id;

  const handleUpdateLeadStage = async (stageId) => {
    const targetStage = stages.find(s => String(s.id) === String(stageId));
    const blockedReason = stageMoveBlockedReason(targetStage);
    if (blockedReason) {
      toast.error(blockedReason);
      return;
    }

    if (!hasUploadOrRecordingForCurrentStage()) {
      toast.error(`Mandatory: You must upload a call record or document in the current stage before moving to '${targetStage?.name || 'next stage'}'.`);
      return;
    }

    let payload = { stage: stageId };

    if (targetStage && EXIT_KINDS.includes(targetStage.kind)) {
      setShowOptions(false);
      const answer = await askExitReason(targetStage, { leadName: lead?.name });
      if (!answer) {
        toast.error('Stage not changed: a reason is required for this stage.');
        return;
      }
      payload = { ...payload, ...answer };
    }

    setUpdatingStage(true);
    try {
      await api.patch(`leads/${id}/`, payload);
      setShowOptions(false);
      toast.success(`Moved to ${targetStage?.name || 'new stage'}`);
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update stage'));
    } finally {
      if (mountedRef.current) setUpdatingStage(false);
    }
  };


  const handleSaveLeadData = async (e) => {
    if (e) e.preventDefault();
    if (savingLeadData) return;
    setSavingLeadData(true);
    try {
      await api.patch(`leads/${id}/`, {
        age: age ? parseInt(age, 10) : null,
        place: place,
        qualification: qualification
      });
      setIsDataModalOpen(false);
      toast.success("Lead data updated successfully");
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update lead data'));
    } finally {
      if (mountedRef.current) setSavingLeadData(false);
    }
  };


  const handleUpdateDealValue = async () => {
    if (savingDealValue) return;
    setSavingDealValue(true);
    try {
      await api.patch(`leads/${id}/`, { deal_value: dealValue || 0 });
      setIsEditingDealValue(false);
      toast.success('Deal value updated');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update deal value'));
    } finally {
      if (mountedRef.current) setSavingDealValue(false);
    }
  };

  const handleUpdateAssignedTo = async () => {
    if (savingAssignee) return;
    setSavingAssignee(true);
    try {
      await api.patch(`leads/${id}/`, { assigned_to: assignedTo || null });
      setIsEditingAssignedTo(false);
      toast.success('Assignee updated');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update assignee'));
    } finally {
      if (mountedRef.current) setSavingAssignee(false);
    }
  };

  const logContactActivity = async (note) => {
    // The Activity model has no 'whatsapp' type, so outreach is logged as a call activity.
    if (!canCreateActivity) return; // users without activities.create cannot add activities
    try {
      await api.post('activities/', { lead: id, activity_type: 'call', note });
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not log this contact in the activity history.'));
    }
  };

  const openWhatsApp = () => {
    if (contactMasked) return; // masked numbers are not dialable
    const phone = lead.phone?.replace(/\D/g, '');
    if (!phone) return;
    // Open synchronously (before any await) so popup blockers allow it
    const text = encodeURIComponent(`Hello ${lead.name}, this is ${user?.username} from CRM. I wanted to follow up with you regarding our recent discussion.`);
    window.open(`https://wa.me/${phone}?text=${text}`, '_blank', 'noopener,noreferrer');
    logContactActivity(`Opened WhatsApp chat with ${lead.name}.`);
  };

  // The Call button is a plain tel: link (opens the phone / softphone app). There is no
  // telephony integration, so we only log that a call was started from the CRM.
  const handlePhoneCall = () => {
    logContactActivity(`Call started from the CRM (phone dialer) to ${lead.name}.`);
  };

  const handleFileUpload = async (e, isRecording = false) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file || uploading) return;

    const formData = new FormData();
    formData.append('file', file);
    formData.append('lead', id);
    let finalName = file.name;
    if (isRecording) {
      finalName = `[Recording] ${finalName}`;
    }
    formData.append('file_name', finalName);
    formData.append('file_size', file.size);
    formData.append('category', isRecording ? 'call_recording' : documentType);

    const uploadToast = toast.loading(isRecording ? 'Uploading recording...' : 'Uploading document...');
    setUploading(true);
    try {
      await api.post('documents/', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      toast.success(isRecording ? 'Recording uploaded successfully!' : 'Document uploaded successfully!', { id: uploadToast });
      fetchData();
    } catch (err) {
      // Surfaces the backend's 400 message (e.g. file type not allowed / file too large)
      toast.error(apiErrorMessage(err, 'Upload failed'), { id: uploadToast });
    } finally {
      if (mountedRef.current) setUploading(false);
      input.value = '';
    }
  };

  const handleDeleteDocument = async (docId) => {
    const ok = await confirmDialog({
      title: 'Delete document?',
      message: 'The file will be removed from this lead permanently.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`documents/${docId}/`);
      toast.success('Document deleted');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete document'));
    }
  };

  const handlePostActivity = async (e) => {
    if (e) e.preventDefault();
    if (!note.trim() || postingActivity) return;
    setPostingActivity(true);
    try {
      await api.post('activities/', {
        lead: id,
        activity_type: activityType,
        note: note.trim()
      });
      setNote('');
      toast.success('Activity saved');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to save activity'));
    } finally {
      if (mountedRef.current) setPostingActivity(false);
    }
  };

  const handleDeleteActivity = async (actId) => {
    const ok = await confirmDialog({
      title: 'Delete activity?',
      message: 'This entry will be removed from the interaction history.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`activities/${actId}/`);
      fetchData();
      toast.success('Activity deleted from history');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete activity'));
    }
  };

  const handleDeleteAudit = async (auditId) => {
    if (!canDeleteAudit) return;
    const ok = await confirmDialog({
      title: 'Delete audit entry?',
      message: 'Audit entries are the change history of this lead. This cannot be undone.',
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`audit-logs/${auditId}/`);
      fetchData();
      toast.success('Audit entry deleted');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete audit entry'));
    }
  };

  const handleOpenScheduleReminder = () => {
    if (!canManageReminders) return;
    if (followUpsBlocked) {
      toast.error("Follow-up / next dates cannot be scheduled for leads in Lost, Next intake or Domestic stages.");
      return;
    }
    if (!hasUploadOrRecordingForCurrentStage()) {
      toast.error("Mandatory: You must upload a document or call recording before scheduling a next date.");
      return;
    }
    setShowReminderModal(true);
  };

  const closeReminderModal = () => {
    if (savingReminder) return;
    setShowReminderModal(false);
    setEditingReminderId(null);
    setReminderNote('');
    setReminderDate('');
  };

  const handleScheduleReminder = async (e) => {
    if (e) e.preventDefault();
    if (!reminderNote.trim() || !reminderDate || savingReminder) return;

    if (!canManageReminders) return;
    if (followUpsBlocked) {
      toast.error("Follow-up / next dates cannot be scheduled for leads in Lost, Next intake or Domestic stages.");
      return;
    }

    if (!hasUploadOrRecordingForCurrentStage()) {
      toast.error("Mandatory: You must upload a document or call recording before scheduling a follow-up date.");
      return;
    }
    setSavingReminder(true);
    try {
      const payload = {
        lead: id,
        note: reminderNote.trim(),
        scheduled_at: new Date(reminderDate).toISOString()
      };
      
      if (editingReminderId) {
        await api.patch(`reminders/${editingReminderId}/`, payload);
      } else {
        await api.post('reminders/', payload);
      }
      
      setShowReminderModal(false);
      setEditingReminderId(null);
      setReminderNote('');
      setReminderDate('');
      toast.success(editingReminderId ? 'Follow-up updated' : 'Follow-up scheduled');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to schedule reminder'));
    } finally {
      if (mountedRef.current) setSavingReminder(false);
    }
  };

  const openEditReminder = (rem) => {
    if (!canWorkReminders) {
      if (followUpsBlocked) toast.error("Follow-up / next dates cannot be modified for leads in Lost, Next intake or Domestic stages.");
      return;
    }
    setEditingReminderId(rem.id);
    setReminderNote(rem.note || '');
    if (rem.scheduled_at) {
      // Format as YYYY-MM-DDThh:mm
      const dateObj = new Date(rem.scheduled_at);
      const tzoffset = (new Date()).getTimezoneOffset() * 60000;
      const localISOTime = (new Date(dateObj - tzoffset)).toISOString().slice(0, 16);
      setReminderDate(localISOTime);
    }
    setShowReminderModal(true);
  };

  const handleToggleReminderStatus = async (reminderId, newStatus) => {
    if (newStatus === 'completed') {
      toast.error("Completed option is removed. Follow-up is updated via stage progression and uploading records.");
      return;
    }
    try {
      await api.patch(`reminders/${reminderId}/`, { status: newStatus });
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update follow-up status'));
    }
  };

  const handleDeleteLead = async () => {
    setShowOptions(false);
    const ok = await confirmDialog({
      title: 'Delete this lead?',
      message: `${lead?.name || 'This lead'} and its history, documents and follow-ups will be deleted. This cannot be undone.`,
      confirmText: 'Delete lead',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`leads/${id}/`);
      toast.success('Lead deleted');
      navigate('/leads');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to delete lead'));
    }
  };

  if (loading) return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', gap: '12px', fontSize: '18px', color: 'var(--brand-blue)' }}><div className="loading-spinner"></div>Loading Lead Details...</div>;
  if (!lead) return <div style={{ padding: '40px', textAlign: 'center' }}><AlertCircle size={48} color="var(--danger)" style={{ marginBottom: '16px', display: 'block', margin: '0 auto' }} /> <h2>Lead not found.</h2> <button onClick={() => navigate('/leads')} className="btn-secondary" style={{ marginTop: '20px' }}>Go back</button></div>;

  const handleClaim = async () => {
    try {
      await api.post(`leads/${id}/claim/`);
      toast.success('You now own this lead');
      fetchData();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not claim this lead'));
    }
  };
  // An older lead whose pipeline differs from its campaign's: the Admin puts it into its campaign's pipeline
  const moveToCampaignPipeline = async () => {
    if (realigning) return;
    const reason = await promptDialog({
      title: "Move to its campaign's pipeline",
      message: `${lead.name} will move into ${lead.campaign_pipeline_name}, the pipeline of its campaign ${lead.campaign_name}. Everything that was entered is kept. Say why, so it is written to the lead's history.`,
      label: 'Why is it moving?',
      required: true,
      multiline: true,
      confirmText: 'Move lead',
    });
    if (!reason) return;
    setRealigning(true);
    try {
      await moveLeadToCampaign(lead.id, { campaign_id: lead.campaign, reason });
      toast.success(`Moved to ${lead.campaign_pipeline_name}`);
      fetchData();
    } catch (err) {
      toast.error(serverMessage(err, 'The lead could not be moved.'));
    } finally {
      setRealigning(false);
    }
  };
  const inSharedQueue = !lead.assigned_to && !isExitLead && !isClosedLead && (canEditLead || canChangeStage);

  // The extra fields of this lead's pipeline, grouped by section, each with the value the lead has
  // (values saved for another pipeline's fields stay stored but are not shown)
  const valueByField = new Map((lead.custom_values || []).map(v => [String(v.field), v.value]));
  const customValueText = (field) => {
    const raw = valueByField.get(String(field.id)) ?? '';
    if (field.field_type === 'checkbox') return raw === '' ? '' : (String(raw).toLowerCase() === 'true' ? 'Yes' : 'No');
    return raw;
  };
  const customInfoGroups = [];
  pipelineFields.forEach(field => {
    const name = field.section || '';
    let group = customInfoGroups.find(g => g.name === name);
    if (!group) { group = { name, fields: [] }; customInfoGroups.push(group); }
    group.fields.push(field);
  });

  return (
    <div className="page-container" style={{ maxWidth: '1400px', margin: '0 auto' }}>
      {inSharedQueue && (
        <div role="note" className="glass-card" style={{ padding: '12px 16px', marginBottom: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <span>This lead is in the shared Sales queue. Nobody owns it yet.</span>
          <button type="button" className="btn-primary" onClick={handleClaim}>Claim this lead</button>
        </div>
      )}
      <div className="page-header-responsive" style={{ marginBottom: isMobile ? '24px' : '32px' }}>
        <button 
          onClick={() => navigate('/leads')}
          style={{ flex: isMobile ? 1 : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', background: 'var(--bg-secondary)', color: 'var(--text-secondary)', padding: isMobile ? '10px 16px' : '8px 16px', borderRadius: isMobile ? '12px' : '20px', fontSize: '14px', fontWeight: '600', border: '1px solid var(--border-color)', transition: 'all 0.2s' }}
        >
          <ArrowLeft size={16} /> {isMobile ? 'Back' : 'Back to Leads'}
        </button>
        
        {(canChangeStage || canEditLead || canDeleteLead) && (
        <div style={{ display: 'flex', gap: '12px', position: 'relative', flex: isMobile ? 1 : 'none' }}>
          <button 
            className="btn-secondary" 
            onClick={() => setShowOptions(!showOptions)}
            style={{ width: isMobile ? '100% ' : 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: isMobile ? '10px 16px' : '8px 16px', borderRadius: '12px' }}
          >
            <MoreVertical size={18} /> Options
          </button>
          
          <AnimatePresence>
            {showOptions && (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                style={{ 
                  position: 'absolute', 
                  top: '100%', 
                  right: 0, 
                  marginTop: '8px', 
                  background: 'var(--bg-secondary)', 
                  border: '1px solid var(--border-color)', 
                  borderRadius: '12px', 
                  width: '180px', 
                  boxShadow: '0 10px 30px rgba(0,0,0,0.1)', 
                  zIndex: 100, 
                  overflow: 'hidden' 
                }}
              >
                <div style={{ padding: '8px' }}>
                  {canChangeStage && (<>
                  <div style={{ height: '1px', background: 'var(--border-color)', margin: '4px 0' }} />
                  <p style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-secondary)', padding: '8px 12px', textTransform: 'uppercase', margin: 0 }}>Change Stage</p>
                  <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                    {pipelineStages.map(s => {
                      const isDisabled = updatingStage || lead.stage === s.id || isStageUpdateDisabled(s);
                      return (
                        <button 
                          key={s.id}
                          onClick={() => handleUpdateLeadStage(s.id)}
                          disabled={isDisabled}
                          style={{ 
                            width: '100%', 
                            textAlign: 'left', 
                            padding: '8px 12px', 
                            background: lead.stage === s.id ? 'var(--bg-tertiary)' : 'none', 
                            display: 'flex', 
                            alignItems: 'center', 
                            gap: '10px', 
                            fontSize: '13px', 
                            color: lead.stage === s.id ? 'var(--brand-blue)' : 'var(--text-primary)',
                            fontWeight: lead.stage === s.id ? '700' : '400',
                            border: 'none',
                            cursor: isDisabled ? 'not-allowed' : 'pointer',
                            opacity: isDisabled && lead.stage !== s.id ? 0.4 : 1
                          }}
                        >
                        <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: s.color || 'var(--brand-blue)' }} />
                        {s.name}
                        </button>
                      );
                    })}
                  </div>
                  </>)}
                  {canEditLead && (<>
                  <div style={{ height: '1px', background: 'var(--border-color)', margin: '4px 0' }} />
                  <button onClick={() => setIsEditModalOpen(true)} style={{ width: '100%', border: 'none', textAlign: 'left', padding: '10px 12px', borderRadius: '8px', background: 'none', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px', color: 'var(--text-primary)', cursor: 'pointer' }}>
                    <Edit3 size={16} /> Edit Details
                  </button>
                  <div style={{ height: '1px', background: 'var(--border-color)', margin: '4px 0' }} />
                  <button onClick={() => { setIsDataModalOpen(true); setShowOptions(false); }} style={{ width: '100%', border: 'none', textAlign: 'left', padding: '10px 12px', borderRadius: '8px', background: 'none', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px', color: 'var(--text-primary)', cursor: 'pointer' }}>
                    <Database size={16} /> Enter Data
                  </button>
                  </>)}
                  {canDeleteLead && (<div style={{ height: '1px', background: 'var(--border-color)', margin: '4px 0' }} />)}
                  {canDeleteLead && (
                    <button 
                      onClick={handleDeleteLead}
                      style={{ width: '100%', border: 'none', textAlign: 'left', padding: '10px 12px', borderRadius: '8px', background: 'none', display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px', color: 'var(--danger)', cursor: 'pointer' }}
                    >
                      <Trash2 size={16} /> Delete Lead
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        )}
      </div>

      {!hasAnyWriteAccess && (
        <div role="note" style={{ marginBottom: '24px', padding: '12px 16px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', borderRadius: '12px', fontSize: '13px', color: 'var(--text-secondary)' }}>
          You have read-only access to this lead.
        </div>
      )}

      {/* Follow-up Accountability Banner */}
      {lead.is_at_risk && canWorkReminders && (
        <motion.div 
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{ 
            marginBottom: '24px', 
            padding: '16px 24px', 
            background: 'rgba(245, 158, 11, 0.1)', 
            border: '1px solid #f59e0b', 
            borderRadius: '16px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', color: '#b45309' }}>
            <AlertCircle size={20} />
            <div>
              <p style={{ fontWeight: '700', fontSize: '15px', margin: 0 }}>Action Required: No Follow-up Scheduled</p>
              <p style={{ fontSize: '13px', margin: 0, opacity: 0.8 }}>This lead has been contacted, but no future follow-up task or reminder is set. Don't lose this prospect!</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleOpenScheduleReminder}
            style={{
              background: '#f59e0b',
              color: 'white', 
              border: 'none', 
              padding: '8px 20px', 
              borderRadius: '12px', 
              fontWeight: '700', 
              fontSize: '13px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              boxShadow: '0 4px 10px rgba(245, 158, 11, 0.3)'
            }}
          >
            Quick Schedule
          </button>
        </motion.div>
      )}

      {lead.missing_required?.length > 0 && (
        <div role="note" aria-label="Missing required details" style={{ marginBottom: '24px', padding: '12px 16px', background: 'var(--warning-soft, #fef3c7)', border: '1px solid #fde68a', borderRadius: '12px', color: '#78350f', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <span>
            <strong>Missing required details:</strong> {lead.missing_required.map(m => m.label).join(', ')}.
          </span>
          {canEditLead && (
            <button type="button" className="btn-secondary" onClick={() => setIsEditModalOpen(true)} style={{ padding: '6px 14px' }}>Fill them in</button>
          )}
        </div>
      )}

      <div className="lead-details-grid">
        {/* Left Column: Profile */}
        <motion.div 
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="lead-side-col"
          style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
        >
          <div className="glass-card" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ background: 'var(--brand-gradient)', height: '100px', position: 'relative' }}>
              <div style={{ 
                position: 'absolute', 
                bottom: '-40px', 
                left: '24px',
                width: '80px', 
                height: '80px', 
                borderRadius: '50%', 
                background: 'white', 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                fontSize: '32px', 
                fontWeight: '700', 
                color: 'var(--brand-blue)',
                boxShadow: '0 4px 10px rgba(0,0,0,0.1)',
                border: '4px solid white'
              }}>
                {lead?.name?.[0]?.toUpperCase() || 'L'}
              </div>
            </div>
            
            <div style={{ padding: '60px 24px 24px' }}>
              <h1 style={{ fontSize: '22px', marginBottom: '4px' }}>{lead.name}</h1>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '24px' }}>
                <div style={{ position: 'relative' }}>
                  <select
                    aria-label="Lead stage"
                    value={lead.stage ?? ''}
                    onChange={(e) => handleUpdateLeadStage(e.target.value)}
                    disabled={updatingStage || !canChangeStage}
                    title={!canChangeStage ? 'You do not have permission to change the stage' : undefined}
                    style={{
                      fontSize: '11px',
                      fontWeight: '700',
                      padding: '4px 24px 4px 10px',
                      borderRadius: '12px',
                      background: 'rgba(59, 130, 246, 0.1)',
                      color: 'var(--brand-blue)',
                      letterSpacing: '0.02em',
                      border: 'none',
                      appearance: 'none',
                      cursor: updatingStage ? 'wait' : 'pointer',
                      backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%233b82f6' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")`,
                      backgroundRepeat: 'no-repeat',
                      backgroundPosition: 'right 8px center',
                    }}
                  >
                    {pipelineStages.map((s) => (
                      <option 
                        key={s.id} 
                        value={s.id}
                        disabled={lead.stage !== s.id && isStageUpdateDisabled(s)}
                      >
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {updatingStage && (
                    <div style={{ position: 'absolute', right: '-20px', top: '50%', transform: 'translateY(-50%)' }}>
                      <div className="loading-spinner" style={{ width: '12px', height: '12px', borderWidth: '2px' }}></div>
                    </div>
                  )}
                </div>
                <span style={{ 
                  fontSize: '11px', 
                  fontWeight: '700', 
                  padding: '4px 10px', 
                  borderRadius: '12px', 
                  background: lead.lead_score >= 70 ? 'rgba(34, 197, 94, 0.1)' : lead.lead_score >= 40 ? 'rgba(234, 179, 8, 0.1)' : 'rgba(107, 114, 128, 0.1)', 
                  color: lead.lead_score >= 70 ? '#22c55e' : lead.lead_score >= 40 ? '#eab308' : '#6b7280',
                  letterSpacing: '0.02em',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}>
                  Score: {lead.lead_score || 0}
                </span>
                <span style={{ 
                  fontSize: '11px', 
                  fontWeight: '700', 
                  padding: '4px 10px', 
                  borderRadius: '12px', 
                  background: 'var(--bg-tertiary)', 
                  color: 'var(--text-secondary)'
                }}>
                  {lead.campaign_name || 'Direct Lead'}
                </span>
                {lead.pipeline_name && (
                  <span style={{ 
                    fontSize: '11px', 
                    fontWeight: '700', 
                    padding: '4px 10px', 
                    borderRadius: '12px', 
                    background: 'rgba(99, 102, 241, 0.1)', 
                    color: '#4338ca'
                  }}>
                    Pipeline: {lead.pipeline_name}
                  </span>
                )}
                {canChangePipeline && (
                  // A lead with a campaign follows its campaign's pipeline, so it moves with its campaign
                  <button
                    type="button"
                    onClick={() => (lead.campaign ? setIsMoveCampaignOpen(true) : setIsPipelineDialogOpen(true))}
                    className="btn-text"
                    style={{ fontSize: '12px', fontWeight: '700', color: 'var(--brand-blue)', padding: '2px 6px' }}
                  >
                    {lead.campaign ? 'Move to another campaign' : 'Change pipeline'}
                  </button>
                )}
              </div>

              {lead.campaign && lead.pipeline_matches_campaign === false && (
                <div className="rbac-banner rbac-banner--warning" role="note" aria-label="Pipeline differs from campaign" style={{ margin: '0 0 16px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <AlertCircle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span style={{ flex: '1 1 220px' }}>
                    This lead is in {lead.pipeline_name} but its campaign {lead.campaign_name} uses {lead.campaign_pipeline_name}.
                  </span>
                  {canChangePipeline && (
                    <button type="button" className="btn-secondary" style={{ minHeight: 36 }} disabled={realigning} onClick={moveToCampaignPipeline}>
                      {realigning ? 'Moving…' : "Move to its campaign's pipeline"}
                    </button>
                  )}
                </div>
              )}

              {lead.ai_status_summary && (
                <div style={{ 
                  margin: '0 0 24px 0', 
                  padding: '16px', 
                  background: 'var(--brand-gradient-soft)', 
                  borderRadius: '16px', 
                  border: '1px solid rgba(59, 130, 246, 0.15)',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.03)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                    <Sparkles size={14} color="var(--brand-blue)" />
                    <span style={{ fontSize: '11px', fontWeight: '800', color: 'var(--brand-blue)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>AI Intelligence Digest</span>
                  </div>
                  <p style={{ fontSize: '14px', margin: 0, lineHeight: '1.6', color: 'var(--text-primary)', fontWeight: '500' }}>{lead.ai_status_summary}</p>
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', borderTop: '1px solid var(--border-color)', paddingTop: '24px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                  <h3 style={{ fontSize: '13px', textTransform: 'uppercase', color: 'var(--text-secondary)', margin: 0, letterSpacing: '0.05em' }}>About</h3>
                  {canEditLead && lead?.collect_demographics !== false && (
                    <button 
                      onClick={() => setIsDataModalOpen(true)}
                      style={{ 
                        background: '#ef4444', 
                        color: 'white', 
                        border: 'none', 
                        padding: '8px 16px', 
                        borderRadius: '8px', 
                        fontSize: '13px', 
                        fontWeight: '700', 
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        boxShadow: '0 2px 4px rgba(239, 68, 68, 0.2)'
                      }}
                    >
                      <Plus size={14} /> Add Data
                    </button>
                  )}
                </div>
                
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <Mail size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Email Address</p>
                    <p style={{ fontSize: '14px', fontWeight: '500', overflowWrap: 'anywhere' }} title={contactMasked && lead.email ? 'Hidden for your role' : undefined}>
                      {lead.email && !contactMasked
                        ? <a href={`mailto:${lead.email}`} style={{ color: 'inherit' }}>{lead.email}</a>
                        : (lead.email || '—')}
                    </p>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <Phone size={16} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Phone Number</p>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                      <p style={{ fontSize: '14px', fontWeight: '500', overflowWrap: 'anywhere', minWidth: 0 }} title={contactMasked && lead.phone ? 'Hidden for your role' : undefined}>{lead.phone || '—'}</p>
                      {lead.phone && !contactMasked && (
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <a
                            href={`tel:${lead.phone.replace(/[^\d+]/g, '')}`}
                            onClick={handlePhoneCall}
                            aria-label={`Call ${lead.name} on ${lead.phone}`}
                            title="Call (opens your phone dialer)"
                            style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '10px', color: 'var(--brand-blue)', background: 'var(--bg-tertiary)' }}
                          >
                            <PhoneCall size={18} aria-hidden="true" />
                          </a>
                          <button
                            type="button"
                            onClick={openWhatsApp}
                            aria-label={`Send WhatsApp message to ${lead.name}`}
                            title="Send WhatsApp message"
                            style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '10px', border: 'none', background: 'var(--bg-tertiary)', cursor: 'pointer' }}
                          >
                            <MessageCircle size={18} fill="#25D366" color="white" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <Building size={16} />
                  </div>
                  <div>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Course</p>
                    <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.company || '—'}</p>
                  </div>
                </div>
                
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <Calendar size={16} />
                  </div>
                  <div>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Creation Date</p>
                    <p style={{ fontSize: '14px', fontWeight: '500' }}>{new Date(lead.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</p>
                  </div>
                </div>

                {lead?.collect_demographics !== false && (
                  <>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                        <UserCheck size={16} />
                      </div>
                      <div>
                        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Age</p>
                        <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.age || '—'}</p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                        <MapPin size={16} />
                      </div>
                      <div>
                        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Place</p>
                        <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.place || '—'}</p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                        <GraduationCap size={16} />
                      </div>
                      <div>
                        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Qualification</p>
                        <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.qualification || '—'}</p>
                      </div>
                    </div>
                  </>
                )}

                {lead.lost_reason && (() => {
                  const isDomestic = leadKind === 'domestic';
                  const isNextIntake = leadKind === 'next_intake';
                  const bgColor = isDomestic ? '#dbeafe' : isNextIntake ? '#fef3c7' : '#fee2e2';
                  const iconColor = isDomestic ? '#3b82f6' : isNextIntake ? '#f59e0b' : '#ef4444';
                  const label = isDomestic ? 'Domestic Reason' : isNextIntake ? 'Next Intake Reason' : 'Lost Reason';
                  return (
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', marginTop: '8px' }}>
                      <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: bgColor, display: 'flex', alignItems: 'center', justifyContent: 'center', color: iconColor }}>
                        <AlertCircle size={16} />
                      </div>
                      <div>
                        <p style={{ fontSize: '12px', color: iconColor, marginBottom: '2px', fontWeight: '600' }}>{label}</p>
                        <p style={{ fontSize: '14px', fontWeight: '500', color: 'var(--text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{lead.lost_reason}</p>
                      </div>
                    </div>
                  );
                })()}


                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--brand-blue)' }}>
                    <TrendingUp size={16} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Deal Value (INR)</p>
                    {isEditingDealValue ? (
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <input
                          type="number"
                          aria-label="Deal value in INR"
                          value={dealValue}
                          onChange={e => setDealValue(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') handleUpdateDealValue();
                            if (e.key === 'Escape') setIsEditingDealValue(false);
                          }}
                          className="glass-input"
                          style={{ padding: '4px 8px', fontSize: '13px', width: '100px' }}
                          autoFocus
                        />
                        <button type="button" onClick={handleUpdateDealValue} disabled={savingDealValue} className="btn-primary" style={{ padding: '4px 8px', fontSize: '11px', borderRadius: '4px' }}>{savingDealValue ? 'Saving…' : 'Save'}</button>
                        <button type="button" onClick={() => { setIsEditingDealValue(false); setDealValue(lead.deal_value || '0.00'); }} disabled={savingDealValue} className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px', borderRadius: '4px' }}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <p style={{ fontSize: '16px', fontWeight: '700', color: 'var(--brand-blue)' }}>₹{parseFloat(lead.deal_value || 0).toLocaleString('en-IN')}</p>
                        {canEditDealValue && (
                        <button type="button" aria-label="Edit deal value" onClick={() => setIsEditingDealValue(true)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '6px' }}>
                          <Edit3 size={12} aria-hidden="true" />
                        </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <User size={16} />
                  </div>
                  <div>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Created By</p>
                    <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.created_by_name || 'System / Imported'}</p>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                  <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'var(--bg-tertiary)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-secondary)' }}>
                    <UserCheck size={16} />
                  </div>
                  <div style={{ flex: 1 }}>
                    <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '2px' }}>Assigned To</p>
                    {isEditingAssignedTo ? (
                      <div style={{ display: 'flex', gap: '4px' }}>
                        <select
                          className="glass-input"
                          aria-label="Assign lead to"
                          value={assignedTo}
                          onChange={e => setAssignedTo(e.target.value)}
                          style={{ padding: '4px 8px', fontSize: '13px', width: '140px', borderRadius: '4px' }}
                        >
                          <option value="">Unassigned</option>
                          {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                        </select>
                        <button type="button" onClick={handleUpdateAssignedTo} disabled={savingAssignee} className="btn-primary" style={{ padding: '4px 8px', fontSize: '11px', borderRadius: '4px' }}>{savingAssignee ? 'Saving…' : 'Save'}</button>
                        <button type="button" onClick={() => { setIsEditingAssignedTo(false); setAssignedTo(lead.assigned_to || ''); }} disabled={savingAssignee} className="btn-secondary" style={{ padding: '4px 8px', fontSize: '11px', borderRadius: '4px' }}>Cancel</button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <p style={{ fontSize: '14px', fontWeight: '500' }}>{lead.assigned_to_name || 'Unassigned'}</p>
                        {canAssign && (
                        <button type="button" aria-label="Change assignee" onClick={() => setIsEditingAssignedTo(true)} style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: '6px' }}>
                          <Edit3 size={12} aria-hidden="true" />
                        </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <AdmissionPanel key={`adm-${lead.id}-${lead.course || ''}`} leadId={lead.id} />

          <EnquiryPanel key={`app-${lead.id}`} leadId={lead.id} canMake={canCreateActivity} />

          <StudentPanel key={`${lead.id}-${lead.pending_action_note || ''}`} lead={lead} stageKind={leadKind} onChanged={fetchData} />

          <div className="glass-card" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '13px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Database size={16} color="var(--brand-blue)" /> Custom Information
              </h3>
              {canEditLead && (
              <button onClick={() => setIsEditModalOpen(true)} style={{ background: 'none', border: 'none', color: 'var(--brand-blue)', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <Edit3 size={12} /> Edit
              </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {pipelineFields.length > 0 ? (
                customInfoGroups.map(group => (
                  <div key={group.name || 'custom-information'} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {group.name && <h4 style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', margin: 0 }}>{group.name}</h4>}
                    {group.fields.map(field => {
                      const missing = lead.missing_required?.some(m => String(m.field_id) === String(field.id));
                      const shown = customValueText(field);
                      return (
                        <div key={field.id}>
                          <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                            {field.label}
                            {missing && <span style={{ color: '#b45309', fontWeight: '700' }}> · required, not filled in yet</span>}
                          </p>
                          <p style={{ fontSize: '14px', fontWeight: '500', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{shown || '—'}</p>
                        </div>
                      );
                    })}
                  </div>
                ))
              ) : (
                <div style={{ padding: '16px', background: 'var(--bg-tertiary)', borderRadius: '8px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
                  {lead.pipeline_name ? `The ${lead.pipeline_name} pipeline has no extra fields.` : 'No custom fields defined.'}
                </div>
              )}
            </div>
          </div>

          {canViewDocuments && (
          <div className="glass-card" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
              <h3 style={{ fontSize: '13px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Paperclip size={16} color="var(--brand-blue)" /> Documents
              </h3>
              {canUploadDocuments && (
              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                <select
                  aria-label="Type of the next document"
                  value={documentType}
                  onChange={(e) => setDocumentType(e.target.value)}
                  disabled={uploading}
                  style={{ fontSize: '12px', padding: '4px 8px', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'white', maxWidth: '220px' }}
                >
                  {DOCUMENT_TYPES.filter((t) => !t.certificate || canSeeCertificates).map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                <label aria-disabled={uploading || undefined} style={{ cursor: uploading ? 'not-allowed' : 'pointer', opacity: uploading ? 0.5 : 1, color: 'var(--text-secondary)', fontSize: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Phone size={14} aria-hidden="true" /> {uploading ? 'Uploading…' : 'Upload Recording'}
                  <input type="file" accept="audio/*,video/mp4" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }} onChange={(e) => handleFileUpload(e, true)} disabled={uploading} />
                </label>
                <label aria-disabled={uploading || undefined} style={{ cursor: uploading ? 'not-allowed' : 'pointer', opacity: uploading ? 0.5 : 1, color: 'var(--brand-blue)', fontSize: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Plus size={14} aria-hidden="true" /> Upload
                  <input type="file" accept=".pdf,image/*,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,audio/*,video/mp4" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }} onChange={(e) => handleFileUpload(e, false)} disabled={uploading} />
                </label>
              </div>
              )}
            </div>
            
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {documents.length > 0 ? (
                documents.map(doc => (
                  <div key={doc.id} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px', background: 'var(--bg-tertiary)', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
                    <div style={{ width: '32px', height: '32px', borderRadius: '6px', background: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--brand-blue)' }}>
                      <FileText size={16} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: '13px', fontWeight: '600', marginBottom: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{doc.file_name}</p>
                      <p style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>{documentTypeLabel(doc.category)} · {(doc.file_size / 1024).toFixed(1)} KB</p>
                    </div>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <a href={doc.file} target="_blank" rel="noreferrer" aria-label={`Open ${doc.file_name}`} style={{ color: 'var(--text-secondary)', padding: '6px', display: 'inline-flex' }}>
                        <Download size={14} aria-hidden="true" />
                      </a>
                      {canDeleteDocuments && (
                      <button type="button" aria-label={`Delete ${doc.file_name}`} onClick={() => handleDeleteDocument(doc.id)} style={{ background: 'none', border: 'none', color: 'var(--danger)', padding: '6px', cursor: 'pointer', display: 'inline-flex' }}>
                        <X size={14} aria-hidden="true" />
                      </button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ padding: '16px', background: 'var(--bg-tertiary)', borderRadius: '8px', textAlign: 'center', color: 'var(--text-secondary)', fontSize: '13px' }}>
                  No documents uploaded.
                </div>
              )}
            </div>
          </div>
          )}
        </motion.div>    
        {/* Activity Timeline Column */}
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="lead-main-col"
          style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
        >
          {canCreateActivity && (
          <div className="glass-card" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ padding: '20px', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText size={18} color="var(--brand-blue)" /> Activity Composer
              </h3>
            </div>
            
            <form onSubmit={handlePostActivity}>
              <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)' }}>
                {[
                  { id: 'call', icon: PhoneCall, label: 'Call' },
                  { id: 'email', icon: MailCheck, label: 'Email' },
                  { id: 'meeting', icon: Calendar, label: 'Meeting' },
                  { id: 'task', icon: CheckCircle2, label: 'Note' }
                ].map(type => (
                  <button
                    key={type.id}
                    type="button"
                    aria-pressed={activityType === type.id}
                    onClick={() => setActivityType(type.id)}
                    style={{
                      flex: 1,
                      padding: '16px 8px',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '4px',
                      background: activityType === type.id ? 'rgba(30, 58, 138, 0.03)' : 'transparent',
                      border: 'none',
                      borderBottom: `2px solid ${activityType === type.id ? 'var(--brand-blue)' : 'transparent'}`,
                      color: activityType === type.id ? 'var(--brand-blue)' : 'var(--text-secondary)',
                      fontWeight: activityType === type.id ? '700' : '500',
                      transition: 'all 0.2s',
                    }}
                  >
                    <type.icon size={16} />
                    <span style={{ fontSize: '12px' }}>{type.label}</span>
                  </button>
                ))}
              </div>
              
              <div style={{ padding: '24px' }}>
                <textarea
                  className="glass-input"
                  aria-label="Activity note"
                  aria-describedby="activity-submit-hint"
                  placeholder={
                    activityType === 'call' ? 'What was discussed on the call?' :
                    activityType === 'email' ? 'Draft your email notes here...' :
                    activityType === 'meeting' ? 'What are the meeting outcomes?' : 'Type your internal notes...'
                  }
                  style={{ minHeight: '140px', marginBottom: '16px', resize: 'vertical', border: '1px solid var(--border-color)', fontSize: '15px' }}
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  onKeyDown={e => {
                    // Enter inserts a newline; Ctrl/Cmd+Enter saves
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      handlePostActivity(e);
                    }
                  }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                  <span id="activity-submit-hint" style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Press <kbd style={{ background: 'var(--bg-tertiary)', padding: '2px 4px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>Ctrl</kbd> + <kbd style={{ background: 'var(--bg-tertiary)', padding: '2px 4px', borderRadius: '4px', border: '1px solid var(--border-color)' }}>Enter</kbd> to save</span>
                  <button type="submit" className="btn-primary" disabled={postingActivity || !note.trim()} style={{ padding: '10px 32px', borderRadius: '24px' }}>
                    {postingActivity ? 'Saving…' : 'Save Activity'}
                  </button>
                </div>
              </div>
            </form>
          </div>
          )}

          {currentTab && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0 4px' }}>
              <h3 style={{ fontSize: '16px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px', margin: 0 }}>
                <Clock size={18} color="var(--text-secondary)" /> {currentTab === 'activity' ? 'Interaction History' : currentTab === 'audit' ? 'Audit Trail' : 'Call History'}
              </h3>
              
              <div role="tablist" aria-label="Lead history" style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px', maxWidth: isMobile ? 'calc(100vw - 40px)' : 'none' }}>
                {visibleTabs.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`lead-tab-${tab.id}`}
                    aria-selected={currentTab === tab.id}
                    aria-controls="lead-history-panel"
                    tabIndex={currentTab === tab.id ? 0 : -1}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => {
                      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                      const order = visibleTabs.map(t => t.id);
                      const idx = order.indexOf(currentTab);
                      const next = order[(idx + (e.key === 'ArrowRight' ? 1 : order.length - 1)) % order.length];
                      setActiveTab(next);
                      document.getElementById(`lead-tab-${next}`)?.focus();
                    }}
                    style={{ 
                      padding: '8px 14px', borderRadius: '20px', fontSize: '11px', fontWeight: '700',
                      background: currentTab === tab.id ? 'var(--brand-blue)' : 'var(--bg-tertiary)',
                      color: currentTab === tab.id ? 'white' : 'var(--text-secondary)',
                      border: 'none', cursor: 'pointer', textTransform: 'uppercase', whiteSpace: 'nowrap'
                    }}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            
            <div id="lead-history-panel" role="tabpanel" aria-labelledby={`lead-tab-${currentTab}`} style={{ position: 'relative', paddingLeft: '32px' }}>
              <div style={{ position: 'absolute', top: '16px', bottom: '16px', left: '11px', width: '2px', background: 'var(--border-color)', zIndex: 0 }} />
              
              <AnimatePresence mode="wait">
                {currentTab === 'activity' ? (
                  <motion.div key="interactions" initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 10 }}>
                    {timelineItems.length === 0 ? (
                      <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                        No interactions recorded yet.
                      </div>
                    ) : (
                      timelineItems.map((item) => {
                        const config = {
                          call: { color: '#3b82f6', icon: PhoneCall, label: 'Call Log' },
                          email: { color: '#6366f1', icon: MailCheck, label: 'Email Outreach' },
                          meeting: { color: '#10b981', icon: Calendar, label: 'Meeting' },
                          task: { color: '#f59e0b', icon: CheckCircle2, label: 'Note' },
                          note: { color: '#f59e0b', icon: CheckCircle2, label: 'Note' },
                          whatsapp: { color: '#16a34a', icon: MailCheck, label: 'WhatsApp' },
                          document: { color: '#2563eb', icon: FileText, label: 'Document Uploaded' }
                        }[item.activity_type || 'document'] || { color: 'var(--text-secondary)', icon: FileText, label: 'Update' };

                        return (
                          <div key={item.id} style={{ position: 'relative', zIndex: 1, marginBottom: '32px' }}>
                            <div style={{ 
                              position: 'absolute', 
                              left: '-32px', 
                              top: '0', 
                              width: '24px', 
                              height: '24px', 
                              borderRadius: '50%', 
                              background: 'white', 
                              border: `2px solid ${config.color}`, 
                              display: 'flex', 
                              alignItems: 'center', 
                              justifyContent: 'center', 
                              color: config.color, 
                              boxShadow: `0 0 0 4px var(--bg-primary), 0 4px 6px rgba(0,0,0,0.05)` 
                            }}>
                              <config.icon size={12} />
                            </div>
                            <div className="glass-card" style={{ 
                              padding: '24px', 
                              marginLeft: '12px', 
                              borderLeft: `4px solid ${config.color}`,
                              background: 'white',
                              boxShadow: '0 4px 12px rgba(0,0,0,0.02)'
                            }}>
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                <span style={{ fontWeight: '800', fontSize: '11px', color: config.color, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{config.label}</span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: '4px' }}>
                                    {new Date(item.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                                  </span>
                                  {item.type === 'activity' && canDeleteActivity && (
                                    <button 
                                      type="button"
                                      aria-label="Delete activity"
                                      onClick={() => handleDeleteActivity(item.raw.id)}
                                      style={{ 
                                        background: 'none', 
                                        border: 'none', 
                                        color: 'var(--danger)', 
                                        cursor: 'pointer', 
                                        padding: '4px',
                                        opacity: 0.5,
                                        transition: 'opacity 0.2s'
                                      }}
                                      onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                      onMouseOut={(e) => e.currentTarget.style.opacity = 0.5}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                  {item.type === 'document' && canDeleteDocuments && (
                                    <button 
                                      type="button"
                                      aria-label="Delete uploaded file"
                                      onClick={() => handleDeleteDocument(item.raw.id)}
                                      style={{ 
                                        background: 'none', 
                                        border: 'none', 
                                        color: 'var(--danger)', 
                                        cursor: 'pointer', 
                                        padding: '4px',
                                        opacity: 0.5,
                                        transition: 'opacity 0.2s'
                                      }}
                                      onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                      onMouseOut={(e) => e.currentTarget.style.opacity = 0.5}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  )}
                                </div>
                              </div>
                              {item.type === 'activity' && callLine(item.raw) && (
                                <p style={{ fontSize: '12px', fontWeight: '700', margin: '0 0 6px', color: 'var(--text-secondary)' }}>{callLine(item.raw)}</p>
                              )}
                              <p style={{ fontSize: '14px', margin: 0, lineHeight: '1.6', color: 'var(--text-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.note}</p>
                              {item.type === 'document' && (
                                <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '12px' }}>
                                  {item.is_recording ? (
                                    <div style={{ flex: 1, background: 'var(--bg-tertiary)', padding: '8px', borderRadius: '12px' }}>
                                      <audio controls src={item.file_url} style={{ width: '100%', height: '32px' }}>
                                        Your browser does not support the audio element.
                                      </audio>
                                    </div>
                                  ) : (
                                    <a href={item.file_url} target="_blank" rel="noreferrer" className="btn-secondary" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', padding: '6px 12px', background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', borderRadius: '6px', color: 'var(--text-primary)', textDecoration: 'none' }}>
                                      <Download size={12} /> Download File
                                    </a>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </motion.div>
                ) : currentTab === 'audit' ? (
                  <motion.div key="audit" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }}>
                    {auditLogs.length === 0 ? (
                      <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                        No audit history available.
                      </div>
                    ) : (
                      [...auditLogs].sort((a,b) => new Date(b.timestamp) - new Date(a.timestamp)).map((log) => (
                        <div key={log.id} style={{ position: 'relative', zIndex: 1, marginBottom: '32px' }}>
                          <div style={{ position: 'absolute', left: '-32px', top: '0', width: '24px', height: '24px', borderRadius: '50%', background: 'white', border: '2px solid #ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ef4444', boxShadow: '0 0 0 4px var(--bg-primary), 0 4px 6px rgba(0,0,0,0.05)' }}>
                            <Edit3 size={12} />
                          </div>
                          <div className="glass-card" style={{ padding: '24px', marginLeft: '12px', borderLeft: '4px solid #ef4444', background: 'white' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                              <span style={{ fontWeight: '800', fontSize: '11px', color: '#ef4444', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{log.action}</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span style={{ fontSize: '11px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: '4px' }}>
                                  {new Date(log.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                                </span>
                                {canDeleteAudit && (
                                <button
                                  type="button"
                                  aria-label="Delete audit entry"
                                  onClick={() => handleDeleteAudit(log.id)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    color: 'var(--danger)',
                                    cursor: 'pointer',
                                    padding: '4px',
                                    opacity: 0.5,
                                    transition: 'opacity 0.2s'
                                  }}
                                  onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                  onMouseOut={(e) => e.currentTarget.style.opacity = 0.5}
                                >
                                  <Trash2 size={14} />
                                </button>
                                )}
                              </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                              <div style={{ padding: '8px 12px', background: '#fef2f2', border: '1px solid #fee2e2', borderRadius: '8px', fontSize: '13px', color: '#991b1b' }}>
                                <span style={{ fontSize: '10px', display: 'block', marginBottom: '2px', opacity: 0.6 }}>PREVIOUS</span>
                                <span style={{ fontWeight: '600', overflowWrap: 'anywhere' }}>{log.old_value || 'None'}</span>
                              </div>
                              <ArrowRight size={14} color="#ef4444" />
                              <div style={{ padding: '8px 12px', background: 'rgba(30, 58, 138, 0.04)', border: '1px solid rgba(30, 58, 138, 0.1)', borderRadius: '8px', fontSize: '13px', color: 'var(--brand-blue)' }}>
                                <span style={{ fontSize: '10px', display: 'block', marginBottom: '2px', opacity: 0.6 }}>UPDATED TO</span>
                                <span style={{ fontWeight: '700', overflowWrap: 'anywhere' }}>{log.new_value}</span>
                              </div>
                            </div>
                            {log.evidence?.length > 0 && (
                              <div style={{ marginTop: '12px', fontSize: '13px' }}>
                                <span style={{ fontWeight: '700', marginRight: '8px' }}>Proof:</span>
                                {log.evidence.map((ev) => (
                                  ev.url
                                    ? <a key={`${ev.type}-${ev.id}`} href={ev.url} target="_blank" rel="noreferrer" style={{ marginRight: '12px', color: 'var(--brand-blue)' }}>{ev.name}</a>
                                    : <span key={`${ev.type}-${ev.id}`} style={{ marginRight: '12px' }}>{ev.name}</span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </motion.div>
                ) : (
                  <motion.div key="calls" initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }}>
                    {callTimelineItems.length === 0 ? (
                      <div className="glass-card" style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                        No call recordings or logs available.
                      </div>
                    ) : (
                      callTimelineItems.map((item) => {
                        if (item.type === 'voip') {
                          return (
                            <div key={item.id} style={{ position: 'relative', zIndex: 1, marginBottom: '32px' }}>
                              <div style={{ position: 'absolute', left: '-32px', top: '0', width: '24px', height: '24px', borderRadius: '50%', background: 'white', border: '2px solid #10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#10b981', boxShadow: '0 0 0 4px var(--bg-primary), 0 4px 6px rgba(0,0,0,0.05)' }}>
                                <PhoneCall size={12} />
                              </div>
                              <div className="glass-card" style={{ padding: '24px', marginLeft: '12px', borderLeft: '4px solid #10b981', background: 'white' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                  <span style={{ fontWeight: '800', fontSize: '11px', color: '#059669', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Call Record</span>
                                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: '4px' }}>
                                    {new Date(item.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                                  </span>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                                  <p style={{ fontSize: '13px', margin: 0, fontWeight: '500', color: 'var(--text-primary)' }}>Duration: {Math.floor(item.duration/60)}m {item.duration%60}s</p>
                                  {item.recording_url && (
                                    <span style={{ fontSize: '10px', color: '#059669', fontWeight: '800', background: '#d1fae5', padding: '2px 6px', borderRadius: '4px' }}>RECORDED</span>
                                  )}
                                </div>
                                <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '16px', fontStyle: 'italic', lineHeight: '1.6' }}>"{item.summary || 'No call summary generated.'}"</p>
                                {item.recording_url && (
                                  <div style={{ background: 'var(--bg-tertiary)', padding: '8px', borderRadius: '12px' }}>
                                    <audio controls src={item.recording_url} style={{ width: '100%', height: '32px' }}>
                                      Your browser does not support the audio element.
                                    </audio>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        } else {
                          return (
                            <div key={item.id} style={{ position: 'relative', zIndex: 1, marginBottom: '32px' }}>
                              <div style={{ position: 'absolute', left: '-32px', top: '0', width: '24px', height: '24px', borderRadius: '50%', background: 'white', border: '2px solid #2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#2563eb', boxShadow: '0 0 0 4px var(--bg-primary), 0 4px 6px rgba(0,0,0,0.05)' }}>
                                <PhoneCall size={12} />
                              </div>
                              <div className="glass-card" style={{ padding: '24px', marginLeft: '12px', borderLeft: '4px solid #2563eb', background: 'white' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                                  <span style={{ fontWeight: '800', fontSize: '11px', color: '#2563eb', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Uploaded Call Recording</span>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '11px', color: 'var(--text-secondary)', background: 'var(--bg-tertiary)', padding: '2px 8px', borderRadius: '4px' }}>
                                      {new Date(item.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                                    </span>
                                    {canDeleteDocuments && (
                                    <button 
                                      type="button"
                                      aria-label="Delete uploaded file"
                                      onClick={() => handleDeleteDocument(item.raw.id)}
                                      style={{ 
                                        background: 'none', 
                                        border: 'none', 
                                        color: 'var(--danger)', 
                                        cursor: 'pointer', 
                                        padding: '4px',
                                        opacity: 0.5,
                                        transition: 'opacity 0.2s'
                                      }}
                                      onMouseOver={(e) => e.currentTarget.style.opacity = 1}
                                      onMouseOut={(e) => e.currentTarget.style.opacity = 0.5}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                    )}
                                  </div>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                                  <p style={{ fontSize: '13px', margin: 0, fontWeight: '600', color: 'var(--text-primary)' }}>File: {item.file_name}</p>
                                  <span style={{ fontSize: '10px', color: '#2563eb', fontWeight: '800', background: '#eff6ff', padding: '2px 6px', borderRadius: '4px' }}>{(item.file_size / 1024 / 1024).toFixed(2)} MB</span>
                                </div>
                                <div style={{ background: 'var(--bg-tertiary)', padding: '8px', borderRadius: '12px' }}>
                                  <audio controls src={item.file_url} style={{ width: '100%', height: '32px' }}>
                                    Your browser does not support the audio element.
                                  </audio>
                                </div>
                              </div>
                            </div>
                          );
                        }
                      })
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
          )}
        </motion.div>
        {/* Right Sidebar Column */}
        <motion.div 
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: 0.1 }}
          className="lead-side-col"
          style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}
        >
          {canViewReminders && (
          <div className="glass-card" style={{ padding: '0', overflow: 'hidden' }}>
            <div style={{ padding: '20px', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
              <h3 style={{ fontSize: '14px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <AlertCircle size={16} color="var(--brand-blue)" /> Upcoming Actions
              </h3>
            </div>
            
            <div style={{ padding: '24px' }}>
              {followUpsBlocked ? (
                <div style={{ padding: '14px 16px', background: 'rgba(239, 68, 68, 0.08)', border: '1px solid rgba(239, 68, 68, 0.2)', borderRadius: '12px', color: '#ef4444', fontSize: '13px', fontWeight: '600', textAlign: 'center', marginBottom: '24px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <AlertCircle size={16} /> Next date / intake cannot be scheduled for {lead?.stage_name || 'this'} stage.
                </div>
              ) : canManageReminders && (
                <button
                  className="btn-primary"
                  onClick={handleOpenScheduleReminder}
                  style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'center', marginBottom: '24px', padding: '12px 16px', borderRadius: '12px', background: 'var(--brand-blue)', color: 'white' }}
                >
                  <Plus size={16} /> Schedule Task
                </button>
              )}
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <AnimatePresence>
                  {reminders.length === 0 ? (
                    <motion.div 
                      key="empty"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      style={{ padding: '32px 20px', background: 'var(--bg-tertiary)', borderRadius: '12px', textAlign: 'center' }}
                    >
                      <AlertCircle size={24} style={{ color: 'var(--text-secondary)', margin: '0 auto 12px', opacity: 0.5 }} />
                      <p style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>No reminders scheduled.</p>
                      {canWorkReminders && (
                        <button onClick={handleOpenScheduleReminder} style={{ background: 'none', color: 'var(--brand-blue)', fontSize: '12px', fontWeight: '700', marginTop: '12px' }}>Click to add one</button>
                      )}
                    </motion.div>
                  ) : (
                    [...reminders].sort((a,b) => new Date(a.scheduled_at) - new Date(b.scheduled_at)).map(rem => (
                      <motion.div 
                        key={rem.id} 
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        style={{ padding: '16px', borderLeft: `4px solid ${rem.status === 'pending' ? 'var(--brand-blue)' : '#f59e0b'}`, background: 'var(--bg-tertiary)', borderRadius: '0 8px 8px 0', transition: 'all 0.3s' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', alignItems: 'center' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <select 
                              value={rem.status}
                              disabled={!canWorkReminders}
                              onChange={(e) => handleToggleReminderStatus(rem.id, e.target.value)}
                              style={{ 
                                border: 'none', 
                                background: rem.status === 'missed' ? 'rgba(239, 68, 68, 0.1)' : 'rgba(59, 130, 246, 0.1)', 
                                fontSize: '11px', 
                                fontWeight: '800', 
                                cursor: 'pointer', 
                                color: rem.status === 'missed' ? '#ef4444' : 'var(--brand-blue)', 
                                padding: '4px 8px', 
                                borderRadius: '6px', 
                                outline: 'none',
                                textTransform: 'uppercase'
                              }}
                            >
                              <option value="pending">Pending</option>
                              <option value="missed">Missed</option>
                              <option value="snoozed">Snoozed</option>
                            </select>
                            <span style={{ fontSize: '12px', fontWeight: '600', color: 'var(--text-secondary)', marginLeft: '4px' }}>
                              Task
                            </span>
                          </div>
                          {canWorkReminders && rem.status === 'pending' && (
                            <button onClick={() => openEditReminder(rem)} style={{ background: 'none', border: 'none', color: 'var(--brand-blue)', fontSize: '12px', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <Edit3 size={12} /> Edit
                            </button>
                          )}
                        </div>
                        <p style={{ fontSize: '13px', color: 'var(--text-primary)', marginBottom: '12px', lineHeight: '1.4', paddingLeft: '4px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{rem.note}</p>
                        <div style={{ fontSize: '11px', fontWeight: '600', color: 'var(--brand-blue)', display: 'flex', alignItems: 'center', gap: '6px', paddingLeft: '4px' }}>
                          <Calendar size={12} /> {new Date(rem.scheduled_at).toLocaleDateString()} at {new Date(rem.scheduled_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
                        </div>
                      </motion.div>
                    ))
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
          )}
        </motion.div>
      </div>

      {/* Reminder Modal */}
      <Dialog
        open={showReminderModal}
        onClose={closeReminderModal}
        title={editingReminderId ? 'Edit Follow-up' : 'Schedule Follow-up'}
        maxWidth={480}
        closeOnBackdrop={!savingReminder}
        footer={(
          <>
            <button type="button" onClick={closeReminderModal} disabled={savingReminder} className="btn-secondary" style={{ padding: '10px 20px', borderRadius: '8px' }}>
              Cancel
            </button>
            <button type="submit" form="lead-reminder-form" disabled={savingReminder} className="btn-primary" style={{ padding: '10px 24px', borderRadius: '8px' }}>
              {savingReminder ? 'Saving…' : (editingReminderId ? 'Save Changes' : 'Schedule Task')}
            </button>
          </>
        )}
      >
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '20px' }}>Set a reminder to keep this lead moving through your pipeline.</p>
        <form id="lead-reminder-form" onSubmit={handleScheduleReminder}>
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="lead-reminder-note" style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>What needs to be done?</label>
            <textarea 
              id="lead-reminder-note"
              className="glass-input" 
              data-autofocus
              required
              placeholder="E.g., Call to discuss the course options..."
              style={{ minHeight: '100px', resize: 'vertical' }}
              value={reminderNote}
              onChange={e => setReminderNote(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="lead-reminder-date" style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>When is it due?</label>
            <input 
              id="lead-reminder-date"
              type="datetime-local" 
              className="glass-input" 
              required
              value={reminderDate}
              onChange={e => setReminderDate(e.target.value)}
            />
          </div>
        </form>
      </Dialog>

      {/* Edit Lead Modal */}
      {lead && (
        <LeadModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          onRefresh={fetchData}
          editLead={lead}
          stages={stages}
          users={users}
        />
      )}

      {canChangePipeline && (
        <ChangePipelineDialog
          open={isPipelineDialogOpen}
          lead={lead}
          onClose={() => setIsPipelineDialogOpen(false)}
          onDone={() => { setIsPipelineDialogOpen(false); fetchData(); }}
        />
      )}
      {canChangePipeline && (
        <MoveCampaignDialog
          open={isMoveCampaignOpen}
          lead={lead}
          onClose={() => setIsMoveCampaignOpen(false)}
          onDone={() => { setIsMoveCampaignOpen(false); fetchData(); }}
        />
      )}

      {/* Enter Lead Data Modal */}
      <Dialog
        open={isDataModalOpen}
        onClose={() => { if (!savingLeadData) setIsDataModalOpen(false); }}
        title="Enter Lead Data"
        maxWidth={480}
        closeOnBackdrop={!savingLeadData}
        footer={(
          <>
            <button type="button" onClick={() => setIsDataModalOpen(false)} disabled={savingLeadData} className="btn-secondary" style={{ padding: '10px 20px', borderRadius: '8px' }}>
              Cancel
            </button>
            <button type="submit" form="lead-data-form" disabled={savingLeadData} className="btn-primary" style={{ padding: '10px 24px', borderRadius: '8px' }}>
              {savingLeadData ? 'Saving…' : 'Save Data'}
            </button>
          </>
        )}
      >
        <p style={{ fontSize: '14px', color: 'var(--text-secondary)', marginBottom: '20px' }}>Provide additional details about the prospect.</p>
        <form id="lead-data-form" onSubmit={handleSaveLeadData}>
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="lead-data-age" style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>Age</label>
            <input 
              id="lead-data-age"
              type="number"
              min="1"
              max="119"
              inputMode="numeric"
              className="glass-input" 
              placeholder="Enter age..."
              value={age}
              onChange={e => setAge(e.target.value)}
            />
          </div>
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="lead-data-place" style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>Place</label>
            <input 
              id="lead-data-place"
              type="text"
              className="glass-input" 
              placeholder="Enter place..."
              value={place}
              onChange={e => setPlace(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="lead-data-qualification" style={{ display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600', color: 'var(--text-primary)' }}>Qualification</label>
            <input 
              id="lead-data-qualification"
              type="text"
              className="glass-input" 
              placeholder="Enter qualification..."
              value={qualification}
              onChange={e => setQualification(e.target.value)}
            />
          </div>
        </form>
      </Dialog>
    </div>
  );
};

export default LeadDetails;
