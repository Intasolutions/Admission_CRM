import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { Link, useNavigate } from 'react-router-dom';
import { Target, Clock, Plus, CheckCircle2, Sparkles, ArrowRight, PieChart as PieChartIcon, Activity } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, AreaChart, Area
} from 'recharts';
import api from '../api/client';
import { asList } from '../api/lists';
import { campaignsApi } from '../api/pipelines';
import { CLOSED_KINDS, EXIT_KINDS } from '../constants/stageKinds';
import LeadModal from '../components/LeadModal';
import RoleOverview from '../components/RoleOverview';
import usePipelines from '../features/pipelines/usePipelines';
import PipelineSelect from '../features/pipelines/PipelineSelect';


// Prefer the lead payload's stage_kind; fall back to the stage's kind by id.
const leadStageKind = (lead, stageKindById) =>
  lead?.stage_kind || stageKindById.get(String(lead?.stage)) || 'open';

// Reminders for leads in closed (Lost / Next intake) stages are not actionable
const filterActiveReminders = (list, leadKindById) => asList(list).filter(r => {
  const kind = r.lead_stage_kind || leadKindById.get(String(r.lead));
  return !CLOSED_KINDS.includes(kind);
});

// Who may read the user list: the same rule as the server (UserViewSet.LIST_USERS in backend/leads/views.py)
const USER_LIST_PERMS = ['users.view', 'leads.assign', 'tasks.assign_others', 'tasks.view_all', 'campaigns.create', 'campaigns.edit', 'reports.view'];
// Only ask for what this person may open: the server would answer 403 (and the browser logs that as an error)
const ask = (allowed, url) => (allowed ? api.get(url) : Promise.reject(new Error('not allowed')));

const Dashboard = () => {
  const navigate = useNavigate();
  const { user, can, canAny, leadScope } = useAuth();
  const canSeeAssignee = can('leads.assign') || leadScope === 'all';
  const [leads, setLeads] = useState([]);
  const [stages, setStages] = useState([]);
  const [users, setUsers] = useState([]);
  const [reminders, setReminders] = useState([]);
  const [serverStats, setServerStats] = useState(null);
  const { pipelines } = usePipelines();
  const [pipelineId, setPipelineId] = useState('');   // '' = all pipelines
  const [campaigns, setCampaigns] = useState([]);
  const [campaignId, setCampaignId] = useState('');     // '' = all campaigns
  const [briefing, setBriefing] = useState(null);
  const [isLeadModalOpen, setIsLeadModalOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  const stageKindById = useMemo(
    () => new Map(stages.map(s => [String(s.id), s.kind || 'open'])),
    [stages]
  );

  const leadsNeedAttention = useMemo(() => {
    return leads.filter(l => {
      if (l.is_final) return false;
      if (!l.is_at_risk) return false;
      return !EXIT_KINDS.includes(leadStageKind(l, stageKindById));
    });
  }, [leads, stageKindById]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const [pipelineValue, setPipelineValue] = useState(0);
  const [loading, setLoading] = useState(true);

  const fetchStats = useCallback(async () => {
      try {
        const results = await Promise.allSettled([
          ask(can('leads.view'), `leads/?no_pagination=true${pipelineId ? `&pipeline_id=${pipelineId}` : ''}${campaignId ? `&campaign=${campaignId}` : ''}`),
          ask(can('reminders.view'), 'reminders/'),
          api.get('stages/'),
          ask(canAny(USER_LIST_PERMS), 'users/'),
          api.get(`leads/pipeline_stats/${pipelineId || campaignId ? `?${[pipelineId && `pipeline_id=${pipelineId}`, campaignId && `campaign=${campaignId}`].filter(Boolean).join('&')}` : ''}`),
          api.get('internal-tasks/daily_briefing/')
        ]);

        const [leadsRes, followupsRes, stagesRes, usersRes, pipelineRes, briefingRes] = results;

        const stagesData = stagesRes.status === 'fulfilled' ? asList(stagesRes.value.data) : [];
        const kindById = new Map(stagesData.map(s => [String(s.id), s.kind || 'open']));
        const leadsData = leadsRes.status === 'fulfilled' ? asList(leadsRes.value.data) : [];
        const leadKindById = new Map(leadsData.map(l => [String(l.id), leadStageKind(l, kindById)]));

        if (pipelineRes.status === 'fulfilled') setServerStats(pipelineRes.value.data);
        if (briefingRes.status === 'fulfilled') {
          setBriefing(briefingRes.value.data);
        } else {
          console.error("Briefing failed:", briefingRes.reason);
        }

        if (leadsRes.status === 'fulfilled') {
          setLeads(leadsData);
          setPipelineValue(leadsData.reduce((sum, l) => sum + parseFloat(l.deal_value || 0), 0));
        }

        if (followupsRes.status === 'fulfilled') {
          const activeFollowups = filterActiveReminders(followupsRes.value.data, leadKindById);
          setReminders(activeFollowups);
        }

        if (stagesRes.status === 'fulfilled') {
          setStages([...stagesData].sort((a, b) => a.order - b.order));
        }

        if (usersRes.status === 'fulfilled') {
          setUsers(asList(usersRes.value.data));
        }
      } catch (err) {
        console.error("Global dashboard fetch error:", err);
      } finally {
        setLoading(false);
      }
  }, [can, canAny, pipelineId, campaignId]);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  // The campaigns for the filter next to the pipeline filter (only for people who may read them: the server answers 403 otherwise)
  const canListCampaigns = canAny(['leads.view', 'campaigns.view']);
  useEffect(() => {
    if (!canListCampaigns) return undefined;
    let alive = true;
    campaignsApi.list().then(list => { if (alive) setCampaigns(list); }).catch(() => { if (alive) setCampaigns([]); });
    return () => { alive = false; };
  }, [canListCampaigns]);

  // The server narrows this forecast by pipeline and by campaign
  const pipelineStats = serverStats;

  // Process data for charts
  const trendData = useMemo(() => {
    if (!leads.length) return [];

    // Group leads by calendar year-month so the same month of different years is not merged
    const groups = leads.reduce((acc, lead) => {
      const date = new Date(lead.created_at);
      if (Number.isNaN(date.getTime())) return acc;
      const key = `${date.getFullYear()}-${date.getMonth()}`;
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});

    const now = new Date();
    const result = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      result.push({
        name: d.toLocaleString('default', { month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: '2-digit' } : {}) }),
        leads: groups[key] || 0
      });
    }
    return result;
  }, [leads]);

  const pieData = useMemo(() => {
    if (!pipelineStats?.source_breakdown) return [];
    return pipelineStats.source_breakdown.map(s => ({
      name: s.lead_source || 'Unknown',
      value: s.count
    }));
  }, [pipelineStats]);

  const COLORS = ['#2563eb', '#10b981', '#60a5fa', '#34d399', '#1e3a8a', '#f59e0b', '#ef4444'];

  const calculateWidth = (val, total) => {
    if (!total || total === 0) return '0%';
    const pct = (val / total) * 100;
    return `${Math.min(100, Math.max(0, pct))}%`;
  };

  // People who work no leads (Finance) get the money overview only, not a wall of empty lead cards
  if (!can('leads.view')) {
    return (
      <div className="page-container">
        <h1 style={{ fontSize: 'var(--font-3xl)', fontWeight: '700', marginBottom: '16px' }}>Dashboard</h1>
        <RoleOverview />
      </div>
    );
  }

  return (
    <div className="page-container">
      <header className="page-header-responsive" style={{ marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-3xl)', fontWeight: '700', color: 'var(--text-primary)', letterSpacing: '-0.02em', marginBottom: '4px' }}>
            Dashboard
          </h1>
          <p style={{ color: 'var(--text-tertiary)', fontSize: 'var(--font-md)', fontWeight: '500' }}>
            Overview of your sales activities, pipeline value, and conversion performance.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          {pipelines.length > 1 && (
            <div>
              <label htmlFor="dashboard-pipeline" className="ui-label">Pipeline</label>
              <PipelineSelect id="dashboard-pipeline" value={pipelineId} onChange={setPipelineId} pipelines={pipelines} allowAll style={{ minWidth: 200 }} />
            </div>
          )}
          {campaigns.length > 0 && (
            <div>
              <label htmlFor="dashboard-campaign" className="ui-label">Campaign</label>
              <select id="dashboard-campaign" className="glass-input" style={{ minWidth: 200 }} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                <option value="">All campaigns</option>
                {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          {can('leads.create') && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => setIsLeadModalOpen(true)}
            >
              <Plus size={16} aria-hidden="true" /> New Lead
            </button>
          )}
        </div>
      </header>
      <RoleOverview key={`${pipelineId}-${campaignId}`} pipelineId={pipelineId} campaignId={campaignId} />

      <LeadModal
        defaultPipelineId={pipelineId || null}
        isOpen={isLeadModalOpen}
        onClose={() => setIsLeadModalOpen(false)}
        onRefresh={fetchStats}
      />

      <AnimatePresence>
        {briefing && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card mobile-stack"
            style={{
              marginBottom: '32px',
              background: 'var(--bg-secondary)',
              borderLeft: '5px solid var(--accent-primary)',
              borderTop: '1px solid var(--border-color)',
              borderRight: '1px solid var(--border-color)',
              borderBottom: '1px solid var(--border-color)',
              borderRadius: 'var(--radius-lg)',
              display: 'flex',
              flexDirection: isMobile ? 'column' : 'row',
              alignItems: isMobile ? 'stretch' : 'center',
              gap: isMobile ? '16px' : '24px',
              padding: isMobile ? '20px' : '24px 30px',
              position: 'relative',
              overflow: 'hidden',
              boxShadow: '0 4px 20px -2px rgba(15, 23, 42, 0.05)'
            }}
          >
            <div style={{
              width: '46px',
              height: '46px',
              borderRadius: '12px',
              background: 'var(--brand-gradient)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'white',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)',
              zIndex: 1,
              flexShrink: 0
            }}>
              <Sparkles size={20} aria-hidden="true" />
            </div>

            <div style={{ flex: 1, minWidth: 0, zIndex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 'var(--font-xs)', fontWeight: '800', color: 'var(--accent-primary)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Daily Briefing</span>
                {typeof briefing.task_count === 'number' && (
                  <>
                    <span aria-hidden="true" style={{ width: '4px', height: '4px', borderRadius: '50%', background: '#cbd5e1' }}></span>
                    <span style={{ fontSize: 'var(--font-xs)', color: 'var(--text-tertiary)', fontWeight: '500' }}>{briefing.task_count} open task{briefing.task_count === 1 ? '' : 's'}</span>
                  </>
                )}
              </div>
              <p style={{ fontSize: 'var(--font-md)', lineHeight: '1.6', color: '#334155', fontWeight: '500' }}>
                {(briefing.briefing || '').split('**').map((part, i) => i % 2 === 1 ? <strong key={i} style={{ color: 'var(--accent-primary)', fontWeight: '700' }}>{part}</strong> : part)}
              </p>
            </div>

            <button
              onClick={() => navigate('/tasks')}
              className="btn-secondary mobile-full"
              style={{
                zIndex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                height: '40px',
                fontSize: 'var(--font-sm)',
                fontWeight: '700',
                borderRadius: '10px',
                width: isMobile ? '100%' : 'auto'
              }}
            >
              Action Center <ArrowRight size={16} aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Leads Missing Follow-up Section */}
      <div className="glass-card" style={{ padding: isMobile ? '20px' : '32px', marginBottom: '32px', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-lg)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: '800', color: 'var(--text-primary)', margin: 0 }}>Leads Missing Follow-up</h2>
            <p style={{ fontSize: '13px', color: 'var(--text-tertiary)', marginTop: '2px', margin: 0 }}>Active leads that currently have no future follow-up dates or reminders scheduled</p>
          </div>
          <div style={{ fontSize: 'var(--font-xs)', fontWeight: '800', background: 'var(--danger-soft)', padding: '6px 14px', borderRadius: '20px', color: 'var(--danger-text)' }}>
            {leadsNeedAttention.length} Need Attention
          </div>
        </div>

        {leadsNeedAttention.length === 0 ? (
          <div style={{ textAlign: 'center', color: 'var(--text-tertiary)', padding: '40px 0' }}>
            <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: 'var(--success-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--success-text)', margin: '0 auto 16px' }}>
              <CheckCircle2 size={24} aria-hidden="true" />
            </div>
            <p style={{ fontSize: '14px', fontWeight: '600', color: 'var(--text-primary)', margin: '0 0 4px' }}>All active leads are covered!</p>
            <p style={{ fontSize: '13px', color: 'var(--text-tertiary)', margin: 0 }}>Every active lead has a follow-up scheduled.</p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', minWidth: '600px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border-color)', color: 'var(--text-tertiary)', fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  <th style={{ padding: '12px 16px' }}>Lead Name</th>
                  <th style={{ padding: '12px 16px' }}>Current Stage</th>
                  <th style={{ padding: '12px 16px' }}>Contact Information</th>
                  {canSeeAssignee && <th style={{ padding: '12px 16px' }}>Assigned Rep</th>}
                  <th style={{ padding: '12px 16px', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {leadsNeedAttention.slice(0, 5).map(l => {
                  const stageObj = stages.find(s => s.id === l.stage);
                  const stageColor = stageObj?.color || '#2563eb';
                  return (
                    <tr
                      key={l.id}
                      onClick={(e) => {
                        if (!e.target.closest('button')) {
                          navigate(`/leads/${l.id}`);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          navigate(`/leads/${l.id}`);
                        }
                      }}
                      tabIndex={0}
                      aria-label={`Open lead ${l.name}`}
                      style={{ borderBottom: '1px solid var(--border-color)', fontSize: '14px', transition: 'background 0.2s', cursor: 'pointer' }}
                      className="table-row-hover"
                    >
                      <td style={{ padding: '16px' }}>
                        <div style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{l.name}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '2px' }}>Source: {l.lead_source || 'Direct'}</div>
                      </td>
                      <td style={{ padding: '16px' }}>
                        <span style={{ fontSize: '12px', fontWeight: '700', padding: '4px 10px', borderRadius: '12px', background: `${stageColor}12`, color: stageColor, display: 'inline-block' }}>
                          {l.stage_name}
                        </span>
                      </td>
                      <td style={{ padding: '16px' }}>
                        <div style={{ color: '#334155', fontWeight: '600' }}>{l.phone || 'No phone'}</div>
                        <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '2px' }}>{l.email || 'No email'}</div>
                      </td>
                      {canSeeAssignee && (
                        <td style={{ padding: '16px', color: 'var(--text-secondary)', fontWeight: '500' }}>
                          {l.assigned_to_name || <span style={{ color: 'var(--text-tertiary)', fontStyle: 'italic' }}>Unassigned</span>}
                        </td>
                      )}
                      <td style={{ padding: '16px', textAlign: 'right' }}>
                        <button
                          type="button"
                          onClick={() => navigate(`/leads/${l.id}`)}
                          className="btn-primary"
                          style={{ padding: '6px 12px', fontSize: 'var(--font-xs)', whiteSpace: 'nowrap' }}
                        >
                          Schedule Follow-up <ArrowRight size={12} aria-hidden="true" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {leadsNeedAttention.length > 5 && (
              <div style={{ textAlign: 'center', marginTop: '20px', paddingTop: '16px', borderTop: '1px solid var(--border-color)' }}>
                <button
                  type="button"
                  onClick={() => navigate('/leads?at_risk=true')}
                  className="btn-text"
                >
                  View all {leadsNeedAttention.length} leads that need attention <ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>


      {/* New Visual Intelligence Grid */}
      <div className="dashboard-grid" style={{ marginBottom: '40px' }}>
        <div className="glass-card" style={{ padding: isMobile ? '20px' : '32px', minHeight: '400px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
            <div>
              <h3 style={{ fontSize: '18px', fontWeight: '700' }}>Inbound Lead Flow</h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>New leads over the last 6 months</p>
            </div>
            <Activity size={20} color="var(--accent-primary)" aria-hidden="true" />
          </div>
          <div style={{ width: '100%', height: '300px' }} role="img" aria-label={`New leads per month: ${trendData.map(d => `${d.name} ${d.leads}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData}>
                <defs>
                  <linearGradient id="colorLeads" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} dy={10} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{ borderRadius: '12px', border: '1px solid var(--border-color)', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.06)', padding: '12px', background: '#ffffff' }}
                  itemStyle={{ fontWeight: 'bold', color: '#2563eb' }}
                />
                <Area type="monotone" dataKey="leads" stroke="#2563eb" strokeWidth={3} fillOpacity={1} fill="url(#colorLeads)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="glass-card" style={{ padding: isMobile ? '20px' : '32px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '700' }}>Source Distribution</h3>
            <PieChartIcon size={20} color="var(--accent-primary)" aria-hidden="true" />
          </div>
          <Link to="/reports?tab=sources" className="btn-text" style={{ marginTop: '-20px', marginBottom: '12px', display: 'inline-block' }}>Full source report</Link>
          <div style={{ width: '100%', height: '240px' }} role="img" aria-label={`Lead sources: ${pieData.map(d => `${d.name} ${d.value}`).join(', ') || 'no data'}`}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {pieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div style={{ marginTop: '20px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            {pieData.slice(0, 4).map((entry, index) => (
              <div key={entry.name} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: COLORS[index % COLORS.length] }}></div>
                <span style={{ fontSize: '11px', fontWeight: '600', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{entry.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="dashboard-grid" style={{ marginBottom: '40px' }}>
        <div className="glass-card" style={{ padding: isMobile ? '20px' : '32px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '32px' }}>
            <div>
              <h3 style={{ fontSize: '18px', fontWeight: '700' }}>Pipeline Forecast</h3>
              <p style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Projected revenue based on deal probability</p>
            </div>
            <div style={{ textAlign: 'right' }}>
              <p style={{ fontSize: '11px', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Weighted Total</p>
              <p style={{ fontSize: 'var(--font-2xl)', fontWeight: '800', color: 'var(--success-text)' }}>₹{Math.round(pipelineStats?.total_forecasted_revenue || 0).toLocaleString('en-IN')}</p>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>of ₹{pipelineValue.toLocaleString('en-IN')} total pipeline value</p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {pipelineStats?.stage_breakdown?.map((stage) => (
              <div key={stage.stage}>
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '4px 12px', marginBottom: '8px', fontSize: 'var(--font-sm)' }}>
                  <span style={{ fontWeight: '600' }}>{stage.stage} <span style={{ color: 'var(--text-secondary)', fontWeight: '400' }}>({stage.count} leads)</span></span>
                  <span style={{ fontWeight: '700' }}>₹{Number(stage.value || 0).toLocaleString('en-IN')} <span style={{ fontSize: 'var(--font-xs)', color: 'var(--success-text)' }}>({stage.probability}% prob.)</span></span>
                </div>
                <div style={{ height: '12px', background: 'var(--bg-tertiary)', borderRadius: '6px', overflow: 'hidden' }}>
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: calculateWidth(stage.value, pipelineValue) }}
                    style={{ height: '100%', background: stage.color || 'var(--accent-primary)', borderRadius: '6px' }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card" style={{ padding: isMobile ? '20px' : '32px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '700' }}>Win Rate Leaderboard</h3>
            <Target size={20} color="var(--success-text)" aria-hidden="true" />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {users.length === 0 ? (
              <p style={{ color: 'var(--text-secondary)', fontSize: '13px', textAlign: 'center' }}>No team data found.</p>
            ) : (
              users
                .filter(u => leadScope === 'all' || u.id === user?.id)
                .slice(0, 5).map(u => {
                  const userLeads = leads.filter(l => l.assigned_to === u.id);
                  const wonLeads = userLeads.filter(l => leadStageKind(l, stageKindById) === 'won').length;
                  const rate = userLeads.length > 0 ? Math.round((wonLeads / userLeads.length) * 100) : 0;

                  return (
                    <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '12px', fontWeight: '800', color: 'var(--accent-primary)' }}>
                          {u.username?.[0]?.toUpperCase() || 'U'}
                        </div>
                        <div>
                          <div style={{ fontSize: '14px', fontWeight: '600' }}>{u.username}</div>
                          <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>{userLeads.length} Leads</div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: 'var(--success-text)' }}>{rate}%</div>
                        <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>Win Rate</div>
                      </div>
                    </div>
                  );
                })
            )}
          </div>
        </div>
      </div>

      <div className="dashboard-grid">
        <div className="glass-card" style={{ gridColumn: '1 / -1', height: 'fit-content', display: 'flex', flexDirection: 'column', minHeight: '500px', minWidth: 0, padding: isMobile ? '20px' : undefined }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
            <h2 style={{ fontSize: '20px' }}>Upcoming Reminders</h2>
            <div style={{ fontSize: 'var(--font-xs)', fontWeight: '800', background: 'var(--accent-soft)', padding: '4px 12px', borderRadius: '20px', color: 'var(--accent-primary)' }}>
              {reminders.filter(r => r.status === 'pending').length} Actions
            </div>
          </div>
          <div style={{ 
            display: 'flex', 
            flexDirection: 'column', 
            gap: '16px',
            flex: 1
          }}>
            {reminders.filter(r => r.status === 'pending').length === 0 ? (
              <div style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: '60px' }}>
                 <Clock size={48} aria-hidden="true" style={{ opacity: 0.2, marginBottom: '16px', display: 'block', margin: '0 auto' }} />
                 {loading ? 'Loading follow-ups…' : 'No pending follow-ups.'}
              </div>
            ) : (
              reminders.filter(r => r.status === 'pending').slice(0, 200).map(rem => (
                <div key={rem.id} style={{ 
                  display: 'flex', 
                  gap: '16px', 
                  borderBottom: '1px solid var(--border-color)', 
                  paddingBottom: '20px', 
                  position: 'relative',
                  transition: 'background 0.2s'
                }}>
                  <div
                    style={{
                      width: '40px',
                      height: '40px',
                      borderRadius: '12px',
                      background: 'var(--accent-soft)',
                      color: 'var(--accent-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0
                    }}
                  >
                    <Clock size={18} aria-hidden="true" />
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/leads/${rem.lead}`)}
                    style={{ cursor: 'pointer', flex: 1, minWidth: 0, background: 'none', textAlign: 'left', padding: 0, color: 'inherit', borderRadius: 'var(--radius-xs)' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '4px' }}>
                      <h4 style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)' }}>{rem.note || 'Unnamed Task'}</h4>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600', color: 'var(--accent-primary)', background: 'var(--accent-soft)', padding: '2px 8px', borderRadius: '4px' }}>
                         <Target size={12} aria-hidden="true" /> {rem.lead_name || 'Lead'}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <Clock size={12} aria-hidden="true" /> {new Date(rem.scheduled_at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })}
                      </div>
                    </div>
                  </button>
                </div>
              ))
            )}
          </div>
          {reminders.filter(r => r.status === 'pending').length > 10 && (
            <button 
              type="button"
              onClick={() => navigate('/archive')}
              style={{ padding: '16px 0', borderTop: '1px solid var(--border-color)', width: '100%', background: 'none', color: 'var(--accent-primary)', fontSize: 'var(--font-sm)', fontWeight: '700', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginTop: '20px' }}
            >
              See All Archive & Reports <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
