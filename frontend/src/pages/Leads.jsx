import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Plus, Search, Filter, MoreHorizontal, User, Mail, Phone,
  Users, Upload, Trash2, AlertCircle, CheckCircle2, Clock,
  ChevronRight, ArrowRight, X, Download, Calendar, Target
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import api from '../api/client';
import { CLOSED_KINDS, EXIT_KINDS } from '../constants/stageKinds';
import { LEAD_SOURCES } from '../constants/leadSources';
import { apiErrorMessage as extractApiError } from '../api/errors';
import LeadModal from '../components/LeadModal';
import { useAuth } from '../context/AuthContext';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import Dialog from '../components/ui/Dialog';
import { confirmDialog } from '../components/ui/confirm';
import { askExitReason } from '../api/lostReasons';
import { pipelinesApi } from '../api/pipelines';
import PipelineSelect from '../features/pipelines/PipelineSelect';

// Visually hidden but still focusable / keyboard operable
const visuallyHidden = {
  position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px',
  overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0
};

const StatusBadge = ({ isAtRisk, lastContacted, isFinal }) => {
  if (isAtRisk) return (
    <div className="badge badge-amber">
      <span className="badge-dot" /> Follow Up Missing
    </div>
  );
  if (!lastContacted && !isFinal) return (
    <div className="badge badge-indigo">
      <span className="badge-dot" /> New
    </div>
  );
  return (
    <div className="badge badge-emerald">
      <span className="badge-dot" /> Healthy
    </div>
  );
};

const reportBulkResult = (res, verb) => {
  const updated = res?.data?.updated ?? res?.data?.deleted ?? 0;
  const errors = Array.isArray(res?.data?.errors) ? res.data.errors : [];
  if (updated > 0) toast.success(`${updated} lead${updated === 1 ? '' : 's'} ${verb}`);
  if (errors.length > 0) {
    const first = errors[0];
    toast.error(`${errors.length} lead${errors.length === 1 ? '' : 's'} failed${first?.error ? `: ${first.error}` : ''}`);
  }
  if (updated === 0 && errors.length === 0) toast('No leads were changed');
};

const Leads = () => {
  const { can, canAny, leadScope } = useAuth();
  const canBulkStage = can('leads.bulk_actions') && can('leads.change_stage');
  const canBulkAssign = can('leads.bulk_actions') && can('leads.assign');
  const canDelete = can('leads.delete');
  const canClaim = can('leads.edit') || can('leads.change_stage');
  const canSelect = canBulkStage || canBulkAssign || canDelete;
  // The user list feeds the assignee pickers and the assigned-to / created-by filters
  const canListUsers = canAny(['leads.assign', 'users.view']);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [pagination, setPagination] = useState({ count: 0, current: 1 });
  const [pageSize, setPageSize] = useState(10);
  const pageSizeRef = useRef(pageSize);
  pageSizeRef.current = pageSize;
  const [selectedLeads, setSelectedLeads] = useState([]);
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get('search') || '');
  const [activeDropdown, setActiveDropdown] = useState(null);
  const [stages, setStages] = useState([]);
  const [pipelines, setPipelines] = useState([]);
  const [users, setUsers] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [filters, setFilters] = useState({ stage: '', assigned_to: '', campaign: '', pipeline_id: '', source: '' });
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: '' });
  const [isBulkStageModalOpen, setIsBulkStageModalOpen] = useState(false);
  const [isBulkAssignModalOpen, setIsBulkAssignModalOpen] = useState(false);
  const [targetStageId, setTargetStageId] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [isBulkSaving, setIsBulkSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const fetchControllerRef = useRef(null);

  // --- Theme Constants ---
  const colors = {
    primary: '#2563eb', // Brand blue
    atRisk: '#f59e0b',  // Amber
    success: '#10b981', // Emerald
    textMain: '#0f172a',
    textSub: '#64748b',
    border: '#e2e8f0',
    glassBg: '#ffffff',
  };

  const fetchLeads = async (page = 1, currentSize = pageSizeRef.current) => {
    // Abort any in-flight request so a slow, stale response can't overwrite newer results
    if (fetchControllerRef.current) fetchControllerRef.current.abort();
    const controller = new AbortController();
    fetchControllerRef.current = controller;
    setLoading(true);
    try {
      const stageId = searchParams.get('stage');
      const assignedToId = searchParams.get('assigned_to');
      const campaignId = searchParams.get('campaign');
      const pipelineFilter = searchParams.get('pipeline_id');
      const sourceFilter = searchParams.get('source');
      const atRisk = searchParams.get('at_risk');
      const missedFollowups = searchParams.get('missed_followups_only');
      const pendingFollowups = searchParams.get('pending_followups');
      let url = `leads/?exclude_final=true`;

      if (currentSize === 'all') {
        url += `&no_pagination=true&page_size=all`;
      } else {
        url += `&page=${page}&page_size=${currentSize}`;
      }

      // Users limited to their own / team leads get the follow-up priority ordering
      if (leadScope === 'own' || leadScope === 'team') {
        url += `&user_priority_view=true`;
      }

      if (stageId) url += `&stage=${stageId}`;
      if (assignedToId) url += `&assigned_to=${assignedToId}`;
      const createdById = searchParams.get('created_by');
      if (createdById) url += `&created_by=${createdById}`;
      if (campaignId) url += `&campaign=${campaignId}`;
      if (pipelineFilter) url += `&pipeline_id=${pipelineFilter}`;
      if (sourceFilter) url += `&source=${encodeURIComponent(sourceFilter)}`;
      if (atRisk) url += `&at_risk=true`;
      if (missedFollowups) url += `&missed_followups_only=true`;
      if (pendingFollowups) url += `&pending_followups=true`;
      if (searchQuery) url += `&search=${encodeURIComponent(searchQuery)}`;
      if (dateRange.startDate) url += `&start_date=${dateRange.startDate}`;
      if (dateRange.endDate) url += `&end_date=${dateRange.endDate}`;
      const res = await api.get(url, { signal: controller.signal });
      if (controller.signal.aborted || fetchControllerRef.current !== controller) return;
      const leadsData = Array.isArray(res.data) ? res.data : (res.data?.results || []);
      const totalCount = Array.isArray(res.data)
        ? res.data.length
        : (typeof res.data?.count === 'number' ? res.data.count : leadsData.length);

      setLeads(leadsData);
      setPagination({ count: totalCount, current: currentSize === 'all' ? 1 : page });
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') return;
      console.error('Fetch leads error:', err);
      setLeads([]);
      toast.error(extractApiError(err, 'Failed to load leads'));
    } finally {
      if (fetchControllerRef.current === controller) setLoading(false);
    }
  };

  useEffect(() => () => fetchControllerRef.current?.abort(), []);

  const fetchStages = async () => {
    try {
      const res = await api.get('stages/');
      setStages(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Fetch stages error:', err);
      toast.error('Failed to load pipeline stages');
    }
  };

  const fetchPipelines = async () => {
    try {
      setPipelines(await pipelinesApi.list());
    } catch (err) {
      console.error('Fetch pipelines error:', err);
    }
  };

  const fetchUsers = useCallback(async () => {
    try {
      const res = await api.get('users/');
      setUsers(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Fetch users error:', err);
      toast.error('Failed to load users');
    }
  }, []);

  const fetchCampaigns = async () => {
    try {
      const res = await api.get('campaigns/');
      setCampaigns(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      console.error('Fetch campaigns error:', err);
      toast.error('Failed to load campaigns');
    }
  };

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    fetchStages();
    fetchPipelines();
    fetchCampaigns();
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Only users who can assign or manage users need the user list
  useEffect(() => {
    if (canListUsers) fetchUsers();
  }, [canListUsers, fetchUsers]);

  // Close row action menus on outside click or Escape
  useEffect(() => {
    if (activeDropdown === null) return undefined;
    const onPointerDown = (e) => {
      if (!e.target.closest('[data-row-menu]')) setActiveDropdown(null);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setActiveDropdown(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeDropdown]);

  // Keep the search box in sync with ?search= (e.g. the header search navigates here again).
  // Only reacts to changes of the URL param itself, so typing locally isn't overwritten.
  const urlSearch = searchParams.get('search') || '';
  useEffect(() => {
    setSearchQuery(urlSearch);
  }, [urlSearch]);

  useEffect(() => {
    const stageId = searchParams.get('stage') || '';
    const assignedToId = searchParams.get('assigned_to') || '';
    const campaignId = searchParams.get('campaign') || '';
    const pipelineFilter = searchParams.get('pipeline_id') || '';
    const sourceFilter = searchParams.get('source') || '';
    setFilters({ stage: stageId, assigned_to: assignedToId, campaign: campaignId, pipeline_id: pipelineFilter, source: sourceFilter });
    if (stageId || assignedToId || campaignId || pipelineFilter || sourceFilter) setShowFilters(true);
  }, [searchParams]);

  useEffect(() => {
    const timer = setTimeout(() => fetchLeads(1, pageSize), searchQuery ? 500 : 0);
    return () => clearTimeout(timer);
    // fetchLeads reads exactly these inputs; stale responses are discarded via AbortController
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, searchQuery, dateRange, pageSize]);

  const handlePageSizeChange = (newSize) => {
    const parsed = newSize === 'all' ? 'all' : Number(newSize);
    setPageSize(parsed);
  };

  // --- Handlers ---
  const toggleSelectAll = () => {
    if (selectedLeads.length === leads.length) setSelectedLeads([]);
    else setSelectedLeads(leads.map(l => l.id));
  };

  const toggleSelectOne = (id) => {
    if (selectedLeads.includes(id)) setSelectedLeads(selectedLeads.filter(sid => sid !== id));
    else setSelectedLeads([...selectedLeads, id]);
  };

  const handleBulkDelete = async () => {
    const count = selectedLeads.length;
    if (!count) return;
    const ok = await confirmDialog({
      title: 'Delete leads?',
      message: `Delete ${count} lead${count === 1 ? '' : 's'} permanently? This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    setIsBulkSaving(true);
    try {
      const res = await api.post('leads/bulk_delete/', { ids: selectedLeads });
      reportBulkResult(res, 'deleted');
      setSelectedLeads([]);
      fetchLeads(pagination.current);
    } catch (err) {
      console.error(err);
      toast.error(err?.response?.status === 403
        ? 'You do not have permission to delete leads.'
        : extractApiError(err, 'Failed to delete leads'));
    } finally {
      setIsBulkSaving(false);
    }
  };

  const handleDeleteLead = async (lead) => {
    setActiveDropdown(null);
    const ok = await confirmDialog({
      title: 'Delete lead?',
      message: `Delete "${lead.name || 'this lead'}" permanently? This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`leads/${lead.id}/`);
      toast.success('Lead deleted');
      setSelectedLeads(prev => prev.filter(id => id !== lead.id));
      fetchLeads(pagination.current);
    } catch (err) {
      console.error(err);
      toast.error(extractApiError(err, 'Failed to delete lead'));
    }
  };

  // Take a lead from the shared Sales queue (nobody owns it yet)
  const handleClaim = async (lead) => {
    try {
      await api.post(`leads/${lead.id}/claim/`);
      toast.success(`You now own ${lead.name}`);
      fetchLeads(pagination.current);
    } catch (err) {
      toast.error(extractApiError(err, 'Could not claim this lead'));
    }
  };

  const handleBulkStageUpdate = async () => {
    if (!targetStageId) return;

    const targetStage = stages.find(s => String(s.id) === String(targetStageId));
    const leadKind = (l) => l.stage_kind ?? stages.find(s => s.id === l.stage)?.kind ?? 'open';

    // Leads in closed stages (Lost / Next intake) cannot be moved to Next intake
    // unless the user may work closed leads.
    if (!can('leads.view_closed') && targetStage?.kind === 'next_intake') {
      const invalidLead = leads.find(l => selectedLeads.includes(l.id) && CLOSED_KINDS.includes(leadKind(l)));
      if (invalidLead) {
        toast.error("Leads in Lost or Next Intake stages cannot be moved to Next Intake.");
        return;
      }
    }

    let exitAnswer = null;
    if (targetStage && EXIT_KINDS.includes(targetStage.kind)) {
      exitAnswer = await askExitReason(targetStage);
      if (!exitAnswer) {
        toast.error('A reason is required for this stage.');
        return;
      }
    }

    setIsBulkSaving(true);
    try {
      const payload = { ids: selectedLeads, stage: targetStageId };
      if (exitAnswer) Object.assign(payload, exitAnswer);
      const res = await api.post('leads/bulk_update/', payload);
      reportBulkResult(res, 'updated');
      setSelectedLeads([]);
      setIsBulkStageModalOpen(false);
      setTargetStageId('');
      fetchLeads(pagination.current);
    } catch (err) {
      console.error(err);
      toast.error(extractApiError(err, 'Failed to update leads. Please check stage sequence or missing document constraints.'));
    } finally {
      setIsBulkSaving(false);
    }
  };

  const handleBulkAssignUser = async () => {
    if (!targetUserId) return;
    setIsBulkSaving(true);
    try {
      const res = await api.post('leads/bulk_update/', { ids: selectedLeads, assigned_to: targetUserId });
      reportBulkResult(res, 'reassigned');
      setSelectedLeads([]);
      setIsBulkAssignModalOpen(false);
      setTargetUserId('');
      fetchLeads(pagination.current);
    } catch (err) {
      console.error(err);
      toast.error(extractApiError(err, 'Failed to reassign leads'));
    } finally {
      setIsBulkSaving(false);
    }
  };

  // CSV export of the leads the user may see (server applies scope and contact masking)
  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const exportFilters = {};
      if (filters.pipeline_id) exportFilters.pipeline_id = filters.pipeline_id;
      if (filters.source) exportFilters.source = filters.source;
      const res = await api.get('leads/export_csv/', { responseType: 'blob', params: Object.keys(exportFilters).length ? exportFilters : undefined });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `leads_export_${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(err?.response?.status === 403 ? 'You do not have permission to export leads.' : 'Export failed');
    } finally {
      setExporting(false);
    }
  };

  const closeBulkModal = () => {
    if (isBulkSaving) return;
    setIsBulkStageModalOpen(false);
    setIsBulkAssignModalOpen(false);
  };

  // More than one pipeline: show the pipeline filter and column, and name the pipeline next to each stage
  const multiPipeline = pipelines.length > 1;
  const columnCount = 7 + (canSelect ? 1 : 0) + (multiPipeline ? 1 : 0);
  const stageGroups = useMemo(() => {
    if (filters.pipeline_id) return [{ name: '', stages: stages.filter(s => String(s.pipeline_id) === String(filters.pipeline_id)) }];
    if (pipelines.length < 2) return [{ name: '', stages }];
    return pipelines
      .map(p => ({ name: p.name, stages: stages.filter(s => s.pipeline_id === p.id) }))
      .filter(g => g.stages.length > 0);
  }, [stages, pipelines, filters.pipeline_id]);

  // A bulk stage change works inside one pipeline: offer that pipeline's stages (and say so when the leads are mixed)
  const selectedPipelineIds = [...new Set(leads.filter(l => selectedLeads.includes(l.id)).map(l => l.pipeline_id))];
  const bulkStages = selectedPipelineIds.length === 1 ? stages.filter(s => s.pipeline_id === selectedPipelineIds[0]) : stages;
  const bulkStageMixed = isBulkStageModalOpen && selectedPipelineIds.length > 1;

  const hasActiveFilters = !!(searchQuery || dateRange.startDate || dateRange.endDate || searchParams.toString());

  const renderEmptyState = () => (
    <div style={{ textAlign: 'center', padding: '48px 20px', color: colors.textSub }}>
      <Users size={36} style={{ opacity: 0.35, display: 'block', margin: '0 auto 12px' }} />
      <p style={{ fontWeight: '700', color: colors.textMain, marginBottom: '4px' }}>No leads found</p>
      <p style={{ fontSize: '13px' }}>
        {hasActiveFilters ? 'Try clearing your search or filters.' : 'Create your first lead to get started.'}
      </p>
    </div>
  );

  const renderMobileCards = () => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '16px' }}>
      {loading && leads.length === 0 && (
        Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="animate-pulse" style={{ height: '110px', background: '#f1f5f9', borderRadius: '12px' }} />
        ))
      )}
      {!loading && leads.length === 0 && renderEmptyState()}
      {leads.map(lead => (
        <div
          key={lead.id}
          className="glass-card"
          onClick={(e) => {
            if (!e.target.closest('input, label, a, button')) {
              navigate(`/leads/${lead.id}`);
            }
          }}
          style={{
            padding: '16px',
            borderLeft: lead.is_at_risk ? `4px solid ${colors.atRisk}` : `4px solid ${colors.primary}`,
            background: 'white',
            position: 'relative',
            cursor: 'pointer'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '12px' }}>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', minWidth: 0 }}>
              {canSelect && (
                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: '36px', minHeight: '36px', margin: '-8px 0 -8px -8px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    aria-label={`Select ${lead.name || 'lead'}`}
                    checked={selectedLeads.includes(lead.id)}
                    onChange={() => toggleSelectOne(lead.id)}
                    style={{ width: '18px', height: '18px', cursor: 'pointer' }}
                  />
                </label>
              )}
              <Link to={`/leads/${lead.id}`} style={{ fontWeight: '700', color: colors.textMain, overflowWrap: 'anywhere' }}>{lead.name}</Link>
            </div>
            <div style={{ fontWeight: '800', color: colors.primary, fontSize: '12px', flexShrink: 0 }}>{lead.lead_score}%</div>
          </div>
          <div style={{ fontSize: '13px', color: colors.textSub, marginBottom: '12px', overflowWrap: 'anywhere' }}>{lead.company || 'No Course'}{multiPipeline && lead.pipeline_name ? ` · ${lead.pipeline_name}` : ''}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <StatusBadge isAtRisk={lead.is_at_risk} lastContacted={lead.last_contacted_at} isFinal={lead.is_final} />
            <Link to={`/leads/${lead.id}`} aria-label={`Open ${lead.name || 'lead'}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minWidth: '36px', minHeight: '36px' }}><ChevronRight size={18} color={colors.textSub} /></Link>
          </div>
        </div>
      ))}
    </div>
  );

  return (
    <div className="page-container" style={{ background: '#f8fafc', minHeight: '100vh', padding: isMobile ? '10px' : '40px' }}>
      {/* Header Section */}
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '4px' }}>
            <h1 style={{ fontSize: '28px', fontWeight: '800', color: colors.textMain, letterSpacing: '-0.02em' }}>All Leads</h1>
            {(leadScope === 'own' || leadScope === 'team') && (
              <span style={{ background: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', padding: '4px 10px', borderRadius: '20px', fontSize: '12px', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Users size={14} aria-hidden="true" /> {leadScope === 'own' ? 'My Leads Only' : 'My & Campaign Leads'}
              </span>
            )}
          </div>
          <p style={{ color: colors.textSub, fontSize: '15px' }}>{pagination.count} active prospects in your funnel</p>
        </div>
        <div style={{ display: 'flex', gap: '12px', width: isMobile ? '100%' : 'auto' }}>
          {can('leads.export') && !isMobile && (
            <button onClick={handleExport} disabled={exporting} className="btn-secondary" style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'white' }}>
              <Download size={18} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export'}
            </button>
          )}
          {can('leads.import') && !isMobile && (
            <button onClick={() => navigate('/leads/upload')} className="btn-secondary" style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'white' }}>
              <Upload size={18} /> Bulk Upload
            </button>
          )}
          {can('leads.create') && (
            <button onClick={() => setIsModalOpen(true)} className="btn-primary" style={{ flex: isMobile ? 1 : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
              <Plus size={20} /> Create Lead
            </button>
          )}
        </div>
      </header>

      <LeadModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} onRefresh={fetchLeads} defaultPipelineId={filters.pipeline_id || null} />

      {/* Main Table Card */}
      <div className="glass-card" style={{ padding: 0, border: '1px solid #e2e8f0', borderRadius: '16px', overflow: 'hidden', background: 'white', boxShadow: '0 1px 3px 0 rgba(0,0,0,0.05)' }}>

        {/* Controls Row */}
        <div style={{ padding: '20px', borderBottom: '1px solid #f1f5f9', display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '16px', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: 1, width: '100%' }}>
            <Search size={18} style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: colors.textSub }} />
            <input
              type="text"
              className="glass-input"
              placeholder="Search by name, phone, course or email..."
              aria-label="Search leads"
              style={{ paddingLeft: '44px', width: '100%', height: '48px', borderRadius: '12px', border: '1px solid #e2e8f0' }}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <button
            className="btn-secondary"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', height: '48px', width: isMobile ? '100%' : 'auto', justifyContent: 'center', borderRadius: '12px', background: (showFilters || dateRange.startDate || dateRange.endDate) ? '#eff6ff' : 'white', borderColor: (dateRange.startDate || dateRange.endDate) ? '#bfdbfe' : '#e2e8f0', color: (dateRange.startDate || dateRange.endDate) ? '#2563eb' : colors.textMain }}
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
          >
            <Filter size={18} /> Filters {(dateRange.startDate || dateRange.endDate) ? '(Active)' : ''} {showFilters && <X size={14} />}
          </button>
        </div>

        {/* Expandable Filters */}
        <AnimatePresence>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
              style={{ overflow: 'hidden', background: '#f8fafc', borderBottom: '1px solid #f1f5f9' }}
            >
              <div style={{ padding: '24px', display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
                {multiPipeline && (
                  <div style={{ minWidth: '200px', flex: 1 }}>
                    <label htmlFor="leads-filter-pipeline" style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>PIPELINE</label>
                    <PipelineSelect
                      id="leads-filter-pipeline"
                      pipelines={pipelines}
                      allowAll
                      value={filters.pipeline_id}
                      style={{ width: '100%', background: 'white' }}
                      onChange={value => {
                        // A stage belongs to one pipeline, so the stage filter starts again
                        const newParams = new URLSearchParams(searchParams);
                        if (value) newParams.set('pipeline_id', value); else newParams.delete('pipeline_id');
                        newParams.delete('stage');
                        navigate(`/leads?${newParams.toString()}`);
                      }}
                    />
                  </div>
                )}

                <div style={{ minWidth: '200px', flex: 1 }}>
                  <label htmlFor="leads-filter-stage" style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>STAGE</label>
                  <select id="leads-filter-stage" className="glass-input" style={{ width: '100%', background: 'white' }} value={filters.stage} onChange={e => {
                    const newParams = new URLSearchParams(searchParams);
                    if (e.target.value) newParams.set('stage', e.target.value); else newParams.delete('stage');
                    navigate(`/leads?${newParams.toString()}`);
                  }}>
                    <option value="">All Stages</option>
                    {stageGroups.map(group => (
                      group.name
                        ? <optgroup key={group.name} label={group.name}>{group.stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                        : group.stages.map(s => <option key={s.id} value={s.id}>{s.name}</option>)
                    ))}
                  </select>
                </div>

                {canListUsers && leadScope !== 'own' && (
                  <div style={{ minWidth: '200px', flex: 1 }}>
                    <label style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>ASSIGNED TO</label>
                    <select
                      className="glass-input"
                      style={{ width: '100%', background: 'white' }}
                      value={searchParams.get('assigned_to') || ''}
                      onChange={e => {
                        const newParams = new URLSearchParams(searchParams);
                        if (e.target.value) newParams.set('assigned_to', e.target.value); else newParams.delete('assigned_to');
                        navigate(`/leads?${newParams.toString()}`);
                      }}
                    >
                      <option value="">All Users</option>
                      <option value="unassigned" style={{ fontWeight: 'bold' }}>Unassigned Leads</option>
                      {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                    </select>
                  </div>
                )}

                {canListUsers && leadScope !== 'own' && (
                  <div style={{ minWidth: '200px', flex: 1 }}>
                    <label style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>CREATED BY</label>
                    <select
                      className="glass-input"
                      style={{ width: '100%', background: 'white' }}
                      value={searchParams.get('created_by') || ''}
                      onChange={e => {
                        const newParams = new URLSearchParams(searchParams);
                        if (e.target.value) newParams.set('created_by', e.target.value); else newParams.delete('created_by');
                        navigate(`/leads?${newParams.toString()}`);
                      }}
                    >
                      <option value="">All Creators</option>
                      {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                    </select>
                  </div>
                )}

                <div style={{ minWidth: '200px', flex: 1 }}>
                  <label style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>CAMPAIGN</label>
                  <select
                    className="glass-input"
                    style={{ width: '100%', background: 'white' }}
                    value={filters.campaign}
                    onChange={e => {
                      const newParams = new URLSearchParams(searchParams);
                      if (e.target.value) newParams.set('campaign', e.target.value); else newParams.delete('campaign');
                      navigate(`/leads?${newParams.toString()}`);
                    }}
                  >
                    <option value="">All Campaigns</option>
                    {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>

                <div style={{ minWidth: '200px', flex: 1 }}>
                  <label htmlFor="leads-filter-source" style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>SOURCE</label>
                  <select
                    id="leads-filter-source"
                    className="glass-input"
                    style={{ width: '100%', background: 'white' }}
                    value={filters.source}
                    onChange={e => {
                      const newParams = new URLSearchParams(searchParams);
                      if (e.target.value) newParams.set('source', e.target.value); else newParams.delete('source');
                      navigate(`/leads?${newParams.toString()}`);
                    }}
                  >
                    <option value="">All Sources</option>
                    {LEAD_SOURCES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                  </select>
                </div>

                <div style={{ minWidth: '180px', flex: 1 }}>
                  <label style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>START DATE (CREATED)</label>
                  <input
                    type="date"
                    className="glass-input"
                    style={{ width: '100%', background: 'white' }}
                    value={dateRange.startDate}
                    onChange={e => setDateRange(prev => ({ ...prev, startDate: e.target.value }))}
                  />
                </div>
                <div style={{ minWidth: '180px', flex: 1 }}>
                  <label style={{ fontSize: '12px', fontWeight: '700', color: colors.textSub, marginBottom: '8px', display: 'block' }}>END DATE (CREATED)</label>
                  <input
                    type="date"
                    className="glass-input"
                    style={{ width: '100%', background: 'white' }}
                    value={dateRange.endDate}
                    onChange={e => setDateRange(prev => ({ ...prev, endDate: e.target.value }))}
                  />
                </div>
                {leadScope === 'all' && (
                  <div role="group" aria-label="Follow-up filters" style={{ minWidth: 0, flex: '1 1 100%', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: '10px' }}>
                    {[
                      { key: 'at_risk', icon: AlertCircle, on: 'Showing At-Risk Only', off: 'Show Not Contacted', bg: '#fee2e2', border: '#ef4444', text: '#dc2626' },
                      { key: 'missed_followups_only', icon: Clock, on: 'Showing Missed Followups', off: 'Missed Followups', bg: '#fee2e2', border: '#ef4444', text: '#dc2626' },
                      { key: 'pending_followups', icon: Calendar, on: 'Showing Pending Followups', off: 'Pending Followups', bg: '#fef3c7', border: '#f59e0b', text: '#b45309' },
                    ].map(chip => {
                      const active = !!searchParams.get(chip.key);
                      const ChipIcon = chip.icon;
                      return (
                        <label
                          key={chip.key}
                          style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', minHeight: '42px', padding: '8px 16px', borderRadius: '12px', background: active ? chip.bg : 'white', border: `1px solid ${active ? chip.border : '#e2e8f0'}`, color: active ? chip.text : colors.textMain, fontWeight: '600', fontSize: '13px' }}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={e => {
                              const newParams = new URLSearchParams(searchParams);
                              if (e.target.checked) newParams.set(chip.key, 'true'); else newParams.delete(chip.key);
                              navigate(`/leads?${newParams.toString()}`);
                            }}
                            onFocus={e => { e.currentTarget.parentElement.style.outline = '2px solid #2563eb'; e.currentTarget.parentElement.style.outlineOffset = '2px'; }}
                            onBlur={e => { e.currentTarget.parentElement.style.outline = 'none'; }}
                            style={visuallyHidden}
                          />
                          <ChipIcon size={16} aria-hidden="true" />
                          {active ? chip.on : chip.off}
                        </label>
                      );
                    })}
                  </div>
                )}
                {(dateRange.startDate || dateRange.endDate) && (
                  <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                    <button
                      onClick={() => setDateRange({ startDate: '', endDate: '' })}
                      className="btn-secondary"
                      style={{ height: '42px', fontSize: '13px', background: '#fee2e2', color: '#dc2626' }}
                    >
                      Clear Dates
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {isMobile ? renderMobileCards() : (
          <div className="table-container" style={{ overflowX: 'auto' }}>
            <table className="data-table" style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #f1f5f9' }}>
                  {canSelect && (
                    <th style={{ padding: '16px', width: '40px' }}>
                      <input type="checkbox" aria-label="Select all leads on this page" checked={selectedLeads.length === leads.length && leads.length > 0} onChange={toggleSelectAll} />
                    </th>
                  )}
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Lead Details</th>
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Health</th>
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Contact</th>
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Value</th>
                  {multiPipeline && <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Pipeline</th>}
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Source</th>
                  <th style={{ textAlign: 'left', padding: '16px', fontSize: '13px', color: colors.textSub }}>Current Stage</th>
                  <th style={{ padding: '16px' }}><span style={visuallyHidden}>Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}><td colSpan={columnCount} style={{ padding: '20px' }}><div className="animate-pulse" style={{ height: '40px', background: '#f1f5f9', borderRadius: '8px' }}></div></td></tr>
                  ))
                ) : leads.length === 0 ? (
                  <tr><td colSpan={columnCount} style={{ padding: 0 }}>{renderEmptyState()}</td></tr>
                ) : leads.map((lead) => (
                  <tr
                    key={lead.id}
                    className="table-row-hover"
                    onClick={(e) => {
                      if (!e.target.closest('input, button, a, [data-row-menu]')) {
                        navigate(`/leads/${lead.id}`);
                      }
                    }}
                    style={{
                      borderBottom: '1px solid #f1f5f9',
                      background: selectedLeads.includes(lead.id) ? '#f5f7ff' : 'transparent',
                      position: 'relative',
                      cursor: 'pointer'
                    }}
                  >
                    {canSelect && (
                      <td style={{ padding: '16px' }}>
                        <input type="checkbox" aria-label={`Select ${lead.name || 'lead'}`} checked={selectedLeads.includes(lead.id)} onChange={() => toggleSelectOne(lead.id)} />
                      </td>
                    )}
                    <td style={{ padding: '16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <div style={{
                          width: '38px', height: '38px', borderRadius: '10px',
                          background: 'linear-gradient(135deg, var(--blue-600) 0%, var(--green-700) 100%)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          color: 'white', fontWeight: '800', fontSize: '13px',
                          boxShadow: '0 2px 8px rgba(37, 99, 235, 0.15)'
                        }}>
                          {lead.name?.[0]?.toUpperCase() || 'L'}
                        </div>
                        <div>
                          <Link to={`/leads/${lead.id}`} style={{ fontWeight: '700', color: '#0f172a', fontSize: '14.5px', textDecoration: 'none' }} onMouseEnter={e => e.currentTarget.style.color = '#2563eb'} onMouseLeave={e => e.currentTarget.style.color = '#0f172a'}>{lead.name}</Link>
                          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: '500' }}>{lead.company || 'No Course'}</div>
                        </div>
                      </div>
                    </td>
                    <td style={{ padding: '16px' }}>
                      <StatusBadge isAtRisk={lead.is_at_risk} lastContacted={lead.last_contacted_at} isFinal={lead.is_final} />
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                        <div style={{ flex: 1, minWidth: '60px', height: '6px', background: '#f1f5f9', borderRadius: '3px', overflow: 'hidden' }}>
                          <div style={{ height: '100%', width: `${lead.lead_score || 0}%`, background: (lead.lead_score || 0) > 75 ? '#10b981' : (lead.lead_score || 0) > 40 ? '#f59e0b' : '#ef4444', borderRadius: '3px' }} />
                        </div>
                        <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700' }}>{lead.lead_score || 0}%</span>
                      </div>
                    </td>
                    <td style={{ padding: '16px' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#334155', fontWeight: '500' }}><Mail size={12} color="#94a3b8" /> {lead.email || '-'}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#334155', fontWeight: '500' }}><Phone size={12} color="#94a3b8" /> {lead.phone || '-'}</div>
                      </div>
                    </td>
                    <td style={{ padding: '16px' }}>
                      <div style={{ fontWeight: '800', color: '#0f172a', fontSize: '15px' }}>₹{(parseFloat(lead.deal_value) || 0).toLocaleString('en-IN')}</div>
                    </td>
                    {multiPipeline && (
                      <td style={{ padding: '16px', fontSize: '13px', color: '#334155', fontWeight: '500' }}>{lead.pipeline_name || '—'}</td>
                    )}
                    <td style={{ padding: '16px', fontSize: '13px', color: '#334155', fontWeight: '500' }}>{lead.source_label || '—'}</td>
                    <td style={{ padding: '16px' }}>
                      <span style={{
                        padding: '4px 10px', borderRadius: '6px', fontSize: '12px', fontWeight: '700',
                        background: '#f8fafc', border: '1px solid #e2e8f0', color: '#334155', display: 'inline-block'
                      }}>
                        {lead.stage_name || 'Inbox'}
                      </span>
                      {!lead.assigned_to && !lead.is_final && canClaim && (
                        <div style={{ marginTop: '6px' }}>
                          <span style={{ fontSize: '11px', color: '#64748b', marginRight: '8px' }}>Shared queue</span>
                          <button type="button" className="btn-primary" aria-label={`Claim ${lead.name || 'lead'}`} onClick={() => handleClaim(lead)} style={{ padding: '3px 10px', fontSize: '11px', borderRadius: '6px' }}>Claim</button>
                        </div>
                      )}
                      {lead.lost_reason && (
                        <div style={{ marginTop: '6px', fontSize: '11px', color: '#dc2626', fontWeight: '500', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <AlertCircle size={10} /> {lead.lost_reason}
                        </div>
                      )}
                    </td>
                    <td style={{ padding: '16px', position: 'relative' }} data-row-menu>
                      <button
                        onClick={() => setActiveDropdown(activeDropdown === lead.id ? null : lead.id)}
                        aria-label={`Actions for ${lead.name || 'lead'}`}
                        aria-haspopup="menu"
                        aria-expanded={activeDropdown === lead.id}
                        style={{ padding: '8px', minWidth: '36px', minHeight: '36px', borderRadius: '8px', border: 'none', background: 'transparent', cursor: 'pointer' }}
                      >
                        <MoreHorizontal size={20} color={colors.textSub} />
                      </button>
                      {activeDropdown === lead.id && (
                        <div role="menu" className="glass-card" style={{ position: 'absolute', right: '40px', top: '8px', zIndex: 100, width: '180px', padding: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.1)', background: 'white', border: '1px solid #e2e8f0' }}>
                          <button role="menuitem" onClick={() => { setActiveDropdown(null); navigate(`/leads/${lead.id}`); }} style={{ width: '100%', textAlign: 'left', padding: '10px', background: 'none', border: 'none', fontSize: '13px', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <ChevronRight size={14} /> View Details
                          </button>
                          {canDelete && (
                            <button role="menuitem" onClick={() => handleDeleteLead(lead)} style={{ width: '100%', textAlign: 'left', padding: '10px', background: 'none', border: 'none', fontSize: '13px', fontWeight: '600', color: '#dc2626', display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <Trash2 size={14} /> Delete
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Footer / Pagination */}
        {(() => {
          const totalPages = pageSize === 'all' ? 1 : Math.max(1, Math.ceil(pagination.count / pageSize));
          return (
            <div style={{
              padding: '16px 24px',
              background: '#f8fafc',
              borderTop: '1px solid #e2e8f0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '16px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '13px', color: colors.textSub, fontWeight: '600' }}>
                  Showing {leads.length} of {pagination.count} leads
                </span>
                {pageSize !== 'all' && pagination.count > 0 && (
                  <span style={{
                    fontSize: '12px',
                    color: colors.primary,
                    background: 'rgba(37, 99, 235, 0.08)',
                    padding: '3px 10px',
                    borderRadius: '12px',
                    fontWeight: '700'
                  }}>
                    Page {pagination.current} of {totalPages}
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '12px', color: colors.textSub, fontWeight: '600' }}>View:</span>
                  <div style={{
                    display: 'inline-flex',
                    background: '#e2e8f0',
                    padding: '3px',
                    borderRadius: '8px',
                    gap: '2px'
                  }}>
                    {[10, 25, 50, 100, 'all'].map((size) => {
                      const isActive = pageSize === size;
                      const label = size === 'all' ? 'View All' : size;
                      return (
                        <button
                          key={size}
                          type="button"
                          onClick={() => handlePageSizeChange(size)}
                          style={{
                            padding: '4px 10px',
                            fontSize: '12px',
                            fontWeight: isActive ? '700' : '600',
                            borderRadius: '6px',
                            border: 'none',
                            background: isActive ? '#ffffff' : 'transparent',
                            color: isActive ? colors.primary : colors.textSub,
                            boxShadow: isActive ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                            cursor: 'pointer',
                            transition: 'all 0.15s ease'
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    disabled={pageSize === 'all' || pagination.current <= 1}
                    onClick={() => fetchLeads(pagination.current - 1)}
                    className="btn-secondary"
                    style={{
                      height: '36px',
                      padding: '0 16px',
                      background: 'white',
                      opacity: (pageSize === 'all' || pagination.current <= 1) ? 0.5 : 1,
                      cursor: (pageSize === 'all' || pagination.current <= 1) ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Previous
                  </button>
                  <button
                    disabled={pageSize === 'all' || pagination.current >= totalPages}
                    onClick={() => fetchLeads(pagination.current + 1)}
                    className="btn-primary"
                    style={{
                      height: '36px',
                      padding: '0 16px',
                      opacity: (pageSize === 'all' || pagination.current >= totalPages) ? 0.5 : 1,
                      cursor: (pageSize === 'all' || pagination.current >= totalPages) ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Next
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Floating Bulk Action Bar */}
      <AnimatePresence>
        {canSelect && selectedLeads.length > 0 && (
          <motion.div
            role="region"
            aria-label="Bulk actions"
            initial={{ y: 100, x: '-50%' }} animate={{ y: 0, x: '-50%' }} exit={{ y: 100, x: '-50%' }}
            style={{
              position: 'fixed', bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))', left: '50%', x: '-50%',
              width: 'max-content', maxWidth: 'calc(100vw - 32px)',
              background: 'rgba(30, 41, 59, 0.95)', backdropFilter: 'blur(12px)',
              padding: '10px 16px', borderRadius: '20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: '12px',
              boxShadow: '0 20px 25px -5px rgba(0,0,0,0.2)', zIndex: 1000, border: '1px solid rgba(255,255,255,0.1)'
            }}
          >
            <div style={{ color: 'white', fontWeight: '700', fontSize: '14px', whiteSpace: 'nowrap' }} aria-live="polite">{selectedLeads.length} Selected</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', justifyContent: 'center' }}>
              {canBulkAssign && (
                <button onClick={() => setIsBulkAssignModalOpen(true)} disabled={isBulkSaving} className="btn-secondary" style={{ minHeight: '40px', fontSize: '13px', background: 'white', padding: '8px 14px' }}>Assign User</button>
              )}
              {canBulkStage && (
                <button onClick={() => setIsBulkStageModalOpen(true)} disabled={isBulkSaving} className="btn-secondary" style={{ minHeight: '40px', fontSize: '13px', background: 'white', padding: '8px 14px' }}>Update Stage</button>
              )}
              {canDelete && (
                <button onClick={handleBulkDelete} disabled={isBulkSaving} style={{ minHeight: '40px', padding: '8px 14px', fontSize: '13px', fontWeight: '600', background: '#dc2626', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer' }}>Delete</button>
              )}
            </div>
            <button
              onClick={() => setSelectedLeads([])}
              aria-label="Clear selection"
              style={{ minWidth: '40px', minHeight: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', color: 'rgba(255,255,255,0.8)', cursor: 'pointer' }}
            >
              <X size={18} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <Dialog
        open={isBulkStageModalOpen || isBulkAssignModalOpen}
        onClose={closeBulkModal}
        title={isBulkStageModalOpen ? 'Bulk Stage Update' : 'Bulk Reassign Leads'}
        maxWidth={420}
        footer={
          <div style={{ display: 'flex', gap: '12px', width: '100%' }}>
            <button className="btn-secondary" style={{ flex: 1, minHeight: '44px', justifyContent: 'center' }} onClick={closeBulkModal} disabled={isBulkSaving}>Cancel</button>
            <button
              className="btn-primary"
              style={{ flex: 1, minHeight: '44px', justifyContent: 'center', opacity: (isBulkSaving || !(isBulkStageModalOpen ? targetStageId : targetUserId)) ? 0.6 : 1 }}
              onClick={isBulkStageModalOpen ? handleBulkStageUpdate : handleBulkAssignUser}
              disabled={isBulkSaving || !(isBulkStageModalOpen ? targetStageId : targetUserId)}
            >
              {isBulkSaving ? 'Applying…' : 'Apply Changes'}
            </button>
          </div>
        }
      >
        <p style={{ color: colors.textSub, marginBottom: '16px', fontSize: '14px' }}>This will affect {selectedLeads.length} selected record{selectedLeads.length === 1 ? '' : 's'}.</p>
        {bulkStageMixed && (
          <p role="alert" className="ui-field-error" style={{ marginBottom: '12px' }}>
            The selected leads are in different pipelines, and a stage belongs to one pipeline. Select leads from one pipeline to change their stage.
          </p>
        )}
        <label htmlFor="bulk-target" style={{ display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px', color: colors.textMain }}>
          {isBulkStageModalOpen ? 'Target stage' : 'Assign to'}
        </label>
        <select
          id="bulk-target"
          className="glass-input"
          style={{ width: '100%', height: '48px', borderRadius: '12px' }}
          value={isBulkStageModalOpen ? targetStageId : targetUserId}
          onChange={e => isBulkStageModalOpen ? setTargetStageId(e.target.value) : setTargetUserId(e.target.value)}
        >
          <option value="">Choose target...</option>
          {(isBulkStageModalOpen ? (bulkStageMixed ? [] : bulkStages) : users).map(item => (
            <option key={item.id} value={item.id}>
              {isBulkStageModalOpen ? item.name : `${item.username}${item.role_name ? ` (${item.role_name})` : ''}`}
            </option>
          ))}
        </select>
      </Dialog>
    </div>
  );
};

export default Leads;
