import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, List as ListIcon, Search, Filter } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { CLOSED_KINDS, EXIT_KINDS } from '../constants/stageKinds';
import { apiErrorMessage as extractApiError } from '../api/errors';
import LeadModal from '../components/LeadModal';
import { useAuth } from '../context/AuthContext';
import { askExitReason } from '../api/lostReasons';
import { nextOpenStage, pipelineLabel } from '../api/pipelines';
import usePipelines from '../features/pipelines/usePipelines';

const PHONE_MAX = 768;      // below this, stages stack vertically
const SHELL_COMPACT = 1024; // at/below this the app shell shows the mobile header instead of the desktop top bar
const MOBILE_HEADER_H = 77; // mobile header: 48px logo + 28px padding + 1px border
const DESKTOP_HEADER_H = 64; // desktop top bar inside <main>

const supportsDvh = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('height', '100dvh');
const VH = supportsDvh ? 'dvh' : 'vh';

const isCoarsePointer = () =>
  typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

const Pipeline = () => {
  const [stages, setStages] = useState([]);
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState({ count: 0, current: 1 });
  const [viewportWidth, setViewportWidth] = useState(window.innerWidth);
  const [isTouch, setIsTouch] = useState(isCoarsePointer());
  const { can } = useAuth();
  const { pipelines, defaultPipeline, loading: pipelinesLoading } = usePipelines();
  const [searchParams, setSearchParams] = useSearchParams();
  // The board shows ONE pipeline at a time: the one in the address (?pipeline=), else the CRM's default
  const chosenId = searchParams.get('pipeline');
  const selectedPipeline = pipelines.find(p => String(p.id) === chosenId) || defaultPipeline;
  const selectedId = selectedPipeline ? selectedPipeline.id : null;
  const canChangeStage = can('leads.change_stage');
  const canSkipStageRules = can('leads.skip_stage_rules');
  const canViewClosed = can('leads.view_closed');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [movingLeadId, setMovingLeadId] = useState(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: '' });
  const [showFilters, setShowFilters] = useState(false);
  const [draggedOverStage, setDraggedOverStage] = useState(null);

  const isMobile = viewportWidth < PHONE_MAX;
  const isCompactShell = viewportWidth <= SHELL_COMPACT;
  const canDrag = !isMobile && !isTouch && canChangeStage;
  const showMoveControl = (isMobile || isTouch) && canChangeStage;

  useEffect(() => {
    const handleResize = () => {
      setViewportWidth(window.innerWidth);
      setIsTouch(isCoarsePointer());
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const fetchData = useCallback(async () => {
    if (!selectedId) return;
    setLoading(true);
    try {
      let leadsUrl = `leads/?no_pagination=true&pipeline_id=${selectedId}`;
      if (dateRange.startDate) leadsUrl += `&start_date=${dateRange.startDate}`;
      if (dateRange.endDate) leadsUrl += `&end_date=${dateRange.endDate}`;

      const [stagesRes, leadsRes] = await Promise.all([
        api.get('stages/', { params: { pipeline_id: selectedId } }),
        api.get(leadsUrl)
      ]);

      const stagesData = Array.isArray(stagesRes.data) ? stagesRes.data : [];
      const leadsData = Array.isArray(leadsRes.data) ? leadsRes.data : leadsRes.data?.results || [];
      const totalCount = Array.isArray(leadsRes.data) ? leadsRes.data.length : (leadsRes.data?.count || 0);

      setStages([...stagesData].sort((a, b) => (a.order || 0) - (b.order || 0)));
      setLeads(leadsData);
      setPagination({ count: totalCount, current: 1 });
    } catch (err) {
      console.error('Pipeline fetch error:', err);
      toast.error(extractApiError(err, 'Failed to load pipeline data'));
    } finally {
      setLoading(false);
    }
  }, [selectedId, dateRange.startDate, dateRange.endDate]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Local filtering for fast search feedback
  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return leads;
    return leads.filter(lead =>
      lead.name?.toLowerCase().includes(q) ||
      lead.email?.toLowerCase().includes(q) ||
      lead.phone?.toLowerCase().includes(q) ||
      lead.company?.toLowerCase().includes(q)
    );
  }, [leads, searchQuery]);

  const leadsByStage = useMemo(() => {
    const map = new Map();
    stages.forEach(s => map.set(String(s.id), { leads: [], total: 0 }));
    filteredLeads.forEach(lead => {
      const bucket = map.get(String(lead.stage));
      if (bucket) {
        bucket.leads.push(lead);
        bucket.total += parseFloat(lead.deal_value) || 0;
      }
    });
    return map;
  }, [stages, filteredLeads]);

  // Horizontal auto-scroll while dragging near the board edges
  const boardRef = useRef(null);
  const scrollInterval = useRef(null);

  const stopScroll = () => {
    clearInterval(scrollInterval.current);
  };

  useEffect(() => () => clearInterval(scrollInterval.current), []);

  const onDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  };

  const handleDragOverScroll = (e) => {
    onDragOver(e);
    if (!boardRef.current) return;

    const { clientX } = e;
    const { left, right } = boardRef.current.getBoundingClientRect();
    const scrollThreshold = 100;

    clearInterval(scrollInterval.current);
    if (clientX < left + scrollThreshold) {
      scrollInterval.current = setInterval(() => { boardRef.current && (boardRef.current.scrollLeft -= 10); }, 10);
    } else if (clientX > right - scrollThreshold) {
      scrollInterval.current = setInterval(() => { boardRef.current && (boardRef.current.scrollLeft += 10); }, 10);
    }
  };

  const onDragStart = (e, leadId) => {
    if (!canDrag) return;
    e.dataTransfer.setData('leadId', leadId.toString());
    e.dataTransfer.effectAllowed = 'move';
  };

  const onDragEnter = (e, stageId) => {
    e.preventDefault();
    setDraggedOverStage(stageId);
  };

  const onDragLeave = (e) => {
    e.preventDefault();
    // Only clear if we're actually leaving the column, not just moving between children
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setDraggedOverStage(null);
  };

  const stageOf = (lead) => stages.find(s => String(s.id) === String(lead.stage));
  const kindOf = (lead) => lead.stage_kind ?? stageOf(lead)?.kind ?? 'open';

  /**
   * Client-side mirror of the server's stage rules (the server enforces them too).
   * Returns a message when the move is not allowed, otherwise null.
   */
  const moveBlockedReason = (lead, targetStage) => {
    // Leads in closed stages cannot be moved to Next intake unless the user may work closed leads
    if (!canViewClosed && CLOSED_KINDS.includes(kindOf(lead)) && targetStage.kind === 'next_intake') {
      return 'Leads in Lost or Next Intake stages cannot be moved to Next Intake.';
    }
    // Only the next stage of this pipeline can be chosen, unless the user may bypass stage rules
    const currentStageObj = stageOf(lead);
    if (!canSkipStageRules && currentStageObj && !EXIT_KINDS.includes(targetStage.kind)) {
      const expected = nextOpenStage(currentStageObj, stages);
      if (!expected || String(expected.id) !== String(targetStage.id)) return 'You can only move to the next stage of this pipeline.';
    }
    return null;
  };

  /**
   * Shared stage-move logic for drag & drop and the touch "Move to stage" control.
   * Applies the same business rules, asks for a mandatory reason on special stages,
   * updates optimistically and only refetches when the server rejects the change.
   */
  const moveLead = async (leadId, stageIdRaw) => {
    const currentLead = leads.find(l => String(l.id) === String(leadId));
    const targetStage = stages.find(s => String(s.id) === String(stageIdRaw));
    if (!currentLead || !targetStage) return;
    if (String(currentLead.stage) === String(targetStage.id)) return;

    if (!canChangeStage) {
      toast.error('You do not have permission to move leads between stages.');
      return;
    }

    const blockedReason = moveBlockedReason(currentLead, targetStage);
    if (blockedReason) {
      toast.error(blockedReason);
      return;
    }

    const isExit = EXIT_KINDS.includes(targetStage.kind);
    const payload = { stage: targetStage.id };
    if (isExit) {
      const answer = await askExitReason(targetStage, { leadName: currentLead.name });
      if (!answer) {
        toast.error('A reason is required for this stage.');
        return;
      }
      Object.assign(payload, answer);
    }

    const previousStage = currentLead.stage;
    setMovingLeadId(currentLead.id);
    // Optimistic UI update
    setLeads(prev => prev.map(l => (l.id === currentLead.id ? { ...l, stage: targetStage.id } : l)));

    try {
      const res = await api.patch(`leads/${currentLead.id}/`, payload);
      if (res?.data && typeof res.data === 'object' && res.data.id === currentLead.id) {
        // Keep the server's view of the lead (stage_name, lost_reason, etc.) without a full refetch
        setLeads(prev => prev.map(l => (l.id === currentLead.id ? { ...l, ...res.data } : l)));
      }
      toast.success(`Moved to ${targetStage.name}`);
    } catch (err) {
      console.error('Move failed:', err);
      setLeads(prev => prev.map(l => (l.id === currentLead.id ? { ...l, stage: previousStage } : l)));
      toast.error(extractApiError(err, 'Failed to move lead'));
      fetchData();
    } finally {
      setMovingLeadId(null);
    }
  };

  const onDrop = (e, stageId) => {
    e.preventDefault();
    stopScroll();
    setDraggedOverStage(null);
    const leadId = e.dataTransfer.getData('leadId');
    if (!leadId) return;
    moveLead(leadId, stageId);
  };

  const showPipelineTabs = pipelines.length > 1;
  const pickPipeline = (id) => {
    if (String(id) === String(selectedId)) return;
    setStages([]);
    setLeads([]);
    setSearchParams({ pipeline: String(id) }, { replace: true });
  };
  const boardLoading = pipelinesLoading || (Boolean(selectedId) && loading && stages.length === 0);

  // On desktop/tablet the board fills the remaining viewport height so only the columns scroll.
  // On phones the stages stack vertically and the page scrolls normally.
  const boardHeight = isMobile
    ? 'auto'
    : `calc(100${VH} - ${isCompactShell ? MOBILE_HEADER_H : DESKTOP_HEADER_H}px)`;

  return (
    <div className="page-container" style={{
      height: boardHeight,
      display: 'flex',
      flexDirection: 'column',
      overflow: isMobile ? 'visible' : 'hidden',
      paddingBottom: isMobile ? undefined : 0
    }}>
      <header className="page-header-responsive" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', padding: isMobile ? '8px 0' : '16px 0', gap: '16px', flexWrap: 'wrap', flexShrink: 0 }}>
        <div>
          <h1 style={{ fontSize: isMobile ? '24px' : '28px', marginBottom: '4px' }}>Pipeline{selectedPipeline && showPipelineTabs ? `: ${selectedPipeline.name}` : ''}</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '13px' }}>
            {!canChangeStage
              ? (isMobile ? 'Stages listed top to bottom · view only' : 'Kanban Board View · view only')
              : isMobile
              ? 'Stages listed top to bottom · use “Move to stage” on a card'
              : canDrag
                ? 'Kanban Board View (Drag & Drop)'
                : 'Kanban Board View · use “Move to stage” on a card'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', width: isMobile ? '100%' : 'auto' }}>
          <button
            className={showFilters ? 'btn-primary' : 'btn-secondary'}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}
            onClick={() => setShowFilters(!showFilters)}
            aria-expanded={showFilters}
          >
            <Filter size={16} /> Filters
          </button>
          <Link to="/leads" className="btn-secondary" style={{ flex: isMobile ? 1 : 'none', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}>
            <ListIcon size={16} /> Table
          </Link>
          {can('leads.create') && (
            <button
              onClick={() => setIsModalOpen(true)}
              className="btn-primary"
              style={{ flex: isMobile ? 1 : 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}
            >
              <Plus size={18} /> Add Lead
            </button>
          )}
        </div>
      </header>

      {showPipelineTabs && (
        <div role="tablist" aria-label="Pipelines" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px', flexShrink: 0 }}>
          {pipelines.map(p => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={p.id === selectedId}
              className={p.id === selectedId ? 'btn-primary' : 'btn-secondary'}
              style={{ fontSize: '13px', padding: '8px 16px' }}
              onClick={() => pickPipeline(p.id)}
            >
              {pipelineLabel(p)}
            </button>
          ))}
        </div>
      )}

      {/* Search and Filters Bar */}
      <AnimatePresence>
        {(showFilters || searchQuery) && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            style={{
              marginBottom: '16px',
              display: 'flex',
              flexDirection: isMobile ? 'column' : 'row',
              flexWrap: 'wrap',
              gap: '12px',
              padding: '16px',
              background: 'rgba(30, 58, 138, 0.03)',
              borderRadius: '12px',
              border: '1px solid var(--border-color)',
              overflow: 'hidden',
              flexShrink: 0
            }}
          >
            <div style={{ position: 'relative', flex: 2, minWidth: isMobile ? 0 : '220px' }}>
              <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} aria-hidden="true" />
              <input
                type="text"
                placeholder="Search leads by name, email, phone or course..."
                aria-label="Search leads"
                className="glass-input"
                style={{ paddingLeft: '36px', height: '42px' }}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            {showFilters && (
              <>
                <div style={{ flex: 1, minWidth: isMobile ? 0 : '150px' }}>
                  <input
                    type="date"
                    className="glass-input"
                    style={{ height: '42px' }}
                    aria-label="Start date (assigned/created)"
                    value={dateRange.startDate}
                    onChange={e => setDateRange(prev => ({ ...prev, startDate: e.target.value }))}
                  />
                </div>
                <div style={{ flex: 1, minWidth: isMobile ? 0 : '150px' }}>
                  <input
                    type="date"
                    className="glass-input"
                    style={{ height: '42px' }}
                    aria-label="End date (assigned/created)"
                    value={dateRange.endDate}
                    onChange={e => setDateRange(prev => ({ ...prev, endDate: e.target.value }))}
                  />
                </div>
                {(dateRange.startDate || dateRange.endDate) && (
                  <button
                    onClick={() => setDateRange({ startDate: '', endDate: '' })}
                    className="btn-secondary"
                    style={{ height: '42px', fontSize: '13px', background: '#fee2e2', color: '#dc2626', justifyContent: 'center' }}
                  >
                    Clear Dates
                  </button>
                )}
              </>
            )}
            {(searchQuery || dateRange.startDate || dateRange.endDate) && (
              <button
                className="btn-secondary"
                style={{ fontSize: '13px', color: 'var(--brand-blue)', fontWeight: '600', justifyContent: 'center', minHeight: '42px' }}
                onClick={() => {
                  setSearchQuery('');
                  setDateRange({ startDate: '', endDate: '' });
                }}
              >
                Clear All
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      <div
        ref={boardRef}
        onDragLeave={stopScroll}
        onDrop={stopScroll}
        aria-busy={loading}
        style={isMobile ? {
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          paddingBottom: '16px'
        } : {
          flex: 1,
          display: 'flex',
          flexDirection: 'row',
          gap: '20px',
          overflowX: 'auto',
          overflowY: 'hidden',
          paddingBottom: '16px',
          alignItems: 'stretch',
          scrollSnapType: isTouch ? 'x mandatory' : undefined,
          WebkitOverflowScrolling: 'touch',
          minHeight: 0
        }}>
        {boardLoading && <p role="status" style={{ padding: '24px', color: 'var(--text-secondary)' }}>Loading Pipeline...</p>}
        {!boardLoading && stages.length === 0 && (
          <p style={{ padding: '24px', color: 'var(--text-secondary)' }}>This pipeline has no stages yet. Add some in Settings &gt; Pipelines.</p>
        )}
        {stages.map(stage => {
          const bucket = leadsByStage.get(String(stage.id)) || { leads: [], total: 0 };
          const stageLeads = bucket.leads;
          const isOver = draggedOverStage === stage.id;
          return (
            <section
              key={stage.id}
              aria-label={`${stage.name}: ${stageLeads.length} leads`}
              onDragOver={canDrag ? handleDragOverScroll : undefined}
              onDragEnter={canDrag ? (e) => onDragEnter(e, stage.id) : undefined}
              onDragLeave={canDrag ? onDragLeave : undefined}
              onDrop={canDrag ? (e) => onDrop(e, stage.id) : undefined}
              style={{
                ...(isMobile
                  ? { width: '100%' }
                  : { minWidth: '300px', maxWidth: '320px', flexBasis: '320px', height: '100%', flexShrink: 0, scrollSnapAlign: 'start' }),
                background: isOver ? '#eff6ff' : '#f8fafc',
                borderRadius: '16px',
                display: 'flex',
                flexDirection: 'column',
                border: isOver ? '2px dashed #2563eb' : '1px solid #e2e8f0',
                boxShadow: isOver ? '0 8px 24px rgba(37, 99, 235, 0.08)' : 'var(--shadow-sm)',
                overflow: 'hidden',
                transition: 'background 0.2s ease, border-color 0.2s ease'
              }}
            >
              {/* Stage Header */}
              <div style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: `4px solid ${stage.color || '#cbd5e1'}`, background: '#ffffff', borderBottom: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <h2 style={{ fontWeight: '800', fontSize: '13px', textTransform: 'uppercase', letterSpacing: '0.04em', color: isOver ? '#2563eb' : '#0f172a', margin: 0 }}>{stage.name}</h2>
                    <span style={{ fontSize: '11px', background: '#eff6ff', color: '#1d4ed8', padding: '1px 6px', borderRadius: '8px', fontWeight: '700' }}>
                      {stageLeads.length}
                    </span>
                  </div>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>₹{bucket.total.toLocaleString('en-IN')}</span>
                </div>
              </div>

              {/* Card List Area */}
              <div
                onDragOver={canDrag ? onDragOver : undefined}
                onDrop={canDrag ? (e) => onDrop(e, stage.id) : undefined}
                style={{
                  padding: '12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  overflowY: isMobile ? 'visible' : 'auto',
                  flex: isMobile ? 'none' : 1,
                  minHeight: 0,
                  scrollbarWidth: 'thin',
                  background: isOver ? 'rgba(37, 99, 235, 0.01)' : '#f8fafc'
                }}>
                {stageLeads.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: isMobile ? '16px 10px' : '40px 10px', color: '#64748b', fontSize: '12px', fontStyle: 'italic' }}>
                    No active prospects
                  </div>
                ) : (
                  stageLeads.map(lead => (
                    <div
                      key={lead.id}
                      draggable={canDrag}
                      onDragStart={(e) => onDragStart(e, lead.id)}
                      className="glass-card"
                      style={{
                        padding: '14px',
                        cursor: canDrag ? 'grab' : 'default',
                        marginBottom: '0',
                        background: '#ffffff',
                        border: '1px solid #e2e8f0',
                        borderRadius: '12px',
                        boxShadow: '0 2px 4px rgba(15, 23, 42, 0.02)',
                        opacity: movingLeadId === lead.id ? 0.6 : 1
                      }}
                    >
                      <Link to={`/leads/${lead.id}`} style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '8px' }}>
                          <span style={{ fontWeight: '700', fontSize: '14.5px', color: '#0f172a', overflowWrap: 'anywhere', minWidth: 0 }}>{lead.name}</span>
                          <span style={{ fontSize: '13.5px', fontWeight: '800', color: '#1d4ed8', flexShrink: 0 }}>₹{(parseFloat(lead.deal_value) || 0).toLocaleString('en-IN')}</span>
                        </div>
                        {lead.company && (
                          <div style={{ fontSize: '12px', color: '#64748b', fontWeight: '500', marginBottom: '10px', overflowWrap: 'anywhere' }}>
                            {lead.company}
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f1f5f9', paddingTop: '10px', marginTop: '10px' }}>
                          <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '500' }}>{lead.updated_at ? new Date(lead.updated_at).toLocaleDateString() : ''}</span>
                          <div aria-hidden="true" style={{
                            width: '24px',
                            height: '24px',
                            borderRadius: '50%',
                            background: 'linear-gradient(135deg, var(--blue-600) 0%, var(--green-700) 100%)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '10px',
                            fontWeight: '800',
                            color: 'white'
                          }}>
                            {lead?.name?.[0]?.toUpperCase()}
                          </div>
                        </div>
                      </Link>
                      {showMoveControl && (
                        <div style={{ marginTop: '10px' }}>
                          <label htmlFor={`move-${lead.id}`} style={{ display: 'block', fontSize: '11px', fontWeight: '700', color: '#475569', marginBottom: '4px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                            Move to stage
                          </label>
                          <select
                            id={`move-${lead.id}`}
                            className="glass-input"
                            style={{ minHeight: '44px', padding: '8px 12px' }}
                            value={String(lead.stage ?? '')}
                            disabled={movingLeadId === lead.id}
                            onChange={(e) => moveLead(lead.id, e.target.value)}
                          >
                            {stages.map(s => {
                              const isCurrent = String(s.id) === String(lead.stage);
                              const blocked = !isCurrent && Boolean(moveBlockedReason(lead, s));
                              return (
                                <option key={s.id} value={String(s.id)} disabled={blocked}>
                                  {s.name}{blocked ? ' (not allowed)' : ''}
                                </option>
                              );
                            })}
                          </select>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

      <div style={{ padding: '12px 20px', borderTop: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#ffffff', borderBottomLeftRadius: '16px', borderBottomRightRadius: '16px', flexShrink: 0 }}>
        <p style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>
          Showing all {pagination.count} leads in {showPipelineTabs && selectedPipeline ? `the ${selectedPipeline.name} pipeline` : 'the pipeline view'}.
        </p>
      </div>

      <LeadModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onRefresh={() => fetchData()}
        defaultPipelineId={selectedId}
      />
    </div>
  );
};

export default Pipeline;
