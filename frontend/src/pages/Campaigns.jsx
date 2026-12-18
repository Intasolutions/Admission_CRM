import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Plus, Megaphone, Edit2, Trash2, Check, Target, DollarSign, AlertTriangle, Users
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';
import Dialog from '../components/ui/Dialog';
import { confirmDialog } from '../components/ui/confirm';
import { pipelinesApi, serverMessage } from '../api/pipelines';
import usePipelines from '../features/pipelines/usePipelines';
import CampaignPipelineSection from '../features/pipelines/CampaignPipelineSection';
import CampaignPipelineDialog from '../features/pipelines/CampaignPipelineDialog';
import { copyStagesBody, defaultNewPipelineName, emptyChoice, stageProblem } from '../features/pipelines/campaignPipelineChoice';

// Text colours chosen for >= 4.5:1 contrast on their tinted backgrounds
const STATUS_COLORS = {
  active: { bg: 'rgba(34, 197, 94, 0.12)', text: '#047857' },
  paused: { bg: 'rgba(234, 179, 8, 0.15)', text: '#b45309' },
  completed: { bg: 'rgba(59, 130, 246, 0.12)', text: '#1d4ed8' },
  planned: { bg: 'rgba(107, 114, 128, 0.12)', text: '#475569' }
};

const StatusBadge = ({ status }) => {
  const style = STATUS_COLORS[status] || STATUS_COLORS.planned;
  return (
    <span style={{
      padding: '4px 12px',
      borderRadius: '20px',
      fontSize: '11px',
      fontWeight: '700',
      textTransform: 'uppercase',
      background: style.bg,
      color: style.text
    }}>
      {status}
    </span>
  );
};

const iconButtonStyle = {
  minWidth: '44px',
  minHeight: '44px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: '8px',
  background: 'none',
  cursor: 'pointer'
};

const labelStyle = { display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600' };


const Campaigns = () => {
  const { can, canAny } = useAuth();
  const canCreate = can('campaigns.create');
  const canEdit = can('campaigns.edit');
  const canDelete = can('campaigns.delete');
  // Budget is marketing/financial data: shown to campaign editors and marketing analysts
  const canSeeBudget = canEdit || can('reports.marketing');
  const needsUserList = canAny(['campaigns.create', 'campaigns.edit']);
  const canMakeStages = can('settings.stages');
  const canChangePipeline = can('leads.change_pipeline');
  const navigate = useNavigate();
  const { pipelines, defaultPipeline, reload: reloadPipelines } = usePipelines();
  const [campaigns, setCampaigns] = useState([]);
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    status: 'planned',
    budget: 0,
    assigned_users: [],
    start_date: '',
    end_date: '',
    collect_demographics: true
  });
  // What was chosen in "Pipeline and stages for this campaign" (the pipeline itself is not part of formData)
  const [choice, setChoice] = useState(emptyChoice);
  const patchChoice = useCallback((patch) => setChoice((prev) => ({ ...prev, ...patch })), []);
  // The "Change pipeline" preview dialog: { campaign, initialTarget, deleteOnCancel } (deleteOnCancel = a copy made a moment ago)
  const [pipelineDialog, setPipelineDialog] = useState(null);
  const [busyCopyId, setBusyCopyId] = useState(null);

  useEffect(() => {
    fetchData();
    // fetchData reads only needsUserList, which is stable once the session has loaded
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchData = async () => {
    try {
      const [campRes, userRes] = await Promise.all([
        api.get('campaigns/'),
        // The member picker is only needed by users who can create/edit campaigns
        needsUserList ? api.get('users/') : Promise.resolve({ data: [] })
      ]);
      setCampaigns(Array.isArray(campRes.data) ? campRes.data : (campRes.data?.results || []));
      setUsers(Array.isArray(userRes.data) ? userRes.data : (userRes.data?.results || []));
    } catch (err) {
      console.error(err);
      toast.error('Failed to load campaigns');
    } finally {
      setLoading(false);
    }
  };

  // A campaign that already has leads keeps its pipeline here: only "Change pipeline" (with its preview) may swap it
  const pipelineLocked = Boolean(editingCampaign && (editingCampaign.lead_count || 0) > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    const makingNew = !pipelineLocked && canMakeStages && choice.mode === 'new';
    const newName = (choice.nameTouched ? choice.newName : defaultNewPipelineName(formData.name)).trim();
    if (makingNew) {
      if (choice.stagesFor !== (choice.sourceId || String(defaultPipeline?.id || ''))) { toast.error('Wait until the stages have loaded.'); return; }
      const problem = stageProblem(choice.stages);
      if (problem) { toast.error(problem); return; }
      if (!newName) { toast.error('Give the new pipeline a name.'); return; }
    }
    setSaving(true);
    let createdPipeline = null;
    let stepFailed = 'save';
    try {
      // Clean data before sending
      const submissionData = {
        ...formData,
        budget: parseFloat(formData.budget) || 0,
        start_date: formData.start_date || null,
        end_date: formData.end_date || null,
      };
      if (makingNew) {
        stepFailed = 'pipeline';
        createdPipeline = await pipelinesApi.copy(choice.sourceId || String(defaultPipeline.id), newName, copyStagesBody(choice.stages));
        stepFailed = 'save';
        submissionData.default_pipeline_id = createdPipeline.id;
      } else if (!pipelineLocked) {
        const wanted = choice.pipelineId || (defaultPipeline ? String(defaultPipeline.id) : '');
        submissionData.default_pipeline_id = wanted ? Number(wanted) : null;
      }

      if (editingCampaign) {
        await api.put(`campaigns/${editingCampaign.id}/`, submissionData);
      } else {
        await api.post('campaigns/', submissionData);
      }
      fetchData();
      reloadPipelines();
      setIsModalOpen(false);
      toast.success(createdPipeline
        ? `${editingCampaign ? 'Campaign updated' : 'Campaign created'} with its new pipeline "${createdPipeline.name}"`
        : (editingCampaign ? 'Campaign updated' : 'Campaign created'));
    } catch (err) {
      console.error(err);
      // Do not leave a pipeline nobody uses behind when the campaign itself could not be saved
      if (createdPipeline) {
        try { await pipelinesApi.remove(createdPipeline.id); } catch { /* it will show in Settings > Pipelines */ }
      }
      toast.error(stepFailed === 'pipeline' ? serverMessage(err, 'The new pipeline could not be made') : apiErrorMessage(err, 'Failed to save campaign'));
    } finally {
      setSaving(false);
    }
  };

  const closeModal = () => {
    if (saving) return;
    setIsModalOpen(false);
  };

  const toggleAssignedUser = (userId) => {
    setFormData(prev => ({
      ...prev,
      assigned_users: prev.assigned_users.includes(userId)
        ? prev.assigned_users.filter(id => id !== userId)
        : [...prev.assigned_users, userId]
    }));
  };

  const handleEdit = (camp) => {
    setEditingCampaign(camp);
    setFormData({
      name: camp.name,
      description: camp.description || '',
      status: camp.status,
      budget: camp.budget,
      assigned_users: camp.assigned_users || [],
      start_date: camp.start_date || '',
      end_date: camp.end_date || '',
      collect_demographics: camp.collect_demographics !== false
    });
    setChoice({ ...emptyChoice(), pipelineId: camp.default_pipeline_id ? String(camp.default_pipeline_id) : '' });
    setIsModalOpen(true);
  };

  const handleDelete = async (camp) => {
    // A campaign with leads is never deleted (its leads would lose the link and the pipeline they follow): finish it instead
    if ((camp.lead_count || 0) > 0) {
      toast.error(`"${camp.name}" has ${camp.lead_count} lead${camp.lead_count === 1 ? '' : 's'}, so it cannot be deleted. Mark it Completed instead.`);
      return;
    }
    const ok = await confirmDialog({
      title: 'Delete campaign?',
      message: `Delete "${camp.name}"? It has no leads. This cannot be undone.`,
      confirmText: 'Delete',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`campaigns/${camp.id}/`);
      toast.success('Campaign deleted');
      fetchData();
    } catch (err) {
      console.error(err);
      toast.error(apiErrorMessage(err, 'Failed to delete campaign'));
    }
  };

  // "Make its own copy": a copy of the shared pipeline, then the campaign switches to it
  const makeOwnCopy = async (camp) => {
    if (busyCopyId) return;
    setBusyCopyId(camp.id);
    let copy = null;
    try {
      copy = await pipelinesApi.copy(camp.default_pipeline_id, defaultNewPipelineName(camp.name));
    } catch (err) {
      toast.error(serverMessage(err, 'The copy could not be made'));
      setBusyCopyId(null);
      return;
    }
    try {
      if ((camp.lead_count || 0) > 0) {
        // Its leads have to move along: the preview dialog does that (the stages keep their names, so leads stay in place)
        setPipelineDialog({ campaign: camp, initialTarget: copy.id, deleteOnCancel: copy.id });
      } else {
        await api.patch(`campaigns/${camp.id}/`, { default_pipeline_id: copy.id });
        toast.success(`${camp.name} now has its own pipeline "${copy.name}"`);
      }
      fetchData();
      reloadPipelines();
    } catch (err) {
      try { await pipelinesApi.remove(copy.id); } catch { /* it will show in Settings > Pipelines */ }
      toast.error(apiErrorMessage(err, 'The campaign could not be connected to its copy'));
    } finally {
      setBusyCopyId(null);
    }
  };

  const closePipelineDialog = async (cancelled) => {
    const dialog = pipelineDialog;
    setPipelineDialog(null);
    if (cancelled && dialog?.deleteOnCancel) {
      // The person said no: do not leave the copy behind
      try { await pipelinesApi.remove(dialog.deleteOnCancel); } catch { /* it will show in Settings > Pipelines */ }
    }
    if (!cancelled) setIsModalOpen(false);
    fetchData();
    reloadPipelines();
  };

  return (
    <div className="page-container">
      <header className="page-header-responsive" style={{ marginBottom: '40px' }}>
        <div>
          <h1 style={{ fontSize: 'clamp(24px, 5vw, 32px)', fontWeight: '800', marginBottom: '8px' }}>Campaigns</h1>
          <p style={{ color: 'var(--text-secondary)' }}>Organize leads and assign teams to specific outreach initiatives.</p>
        </div>
        {canCreate && (
          <button
            className="btn-primary"
            style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 24px' }}
            onClick={() => {
              setEditingCampaign(null);
              setFormData({ name: '', description: '', status: 'planned', budget: 0, assigned_users: [], start_date: '', end_date: '', collect_demographics: true });
              setChoice(emptyChoice());
              setIsModalOpen(true);
            }}
          >
            <Plus size={20} /> New Campaign
          </button>
        )}
      </header>

      {/* Stats row */}
      <div className="stat-grid" style={{ marginBottom: '40px' }}>
        {[
          { label: 'Active Campaigns', value: campaigns.filter(c => c.status === 'active').length, icon: Megaphone, color: '#3b82f6' },
          { label: 'Total Leads Associated', value: campaigns.reduce((acc, c) => acc + (c.lead_count || 0), 0), icon: Target, color: '#047857' },
          canSeeBudget && { label: 'Total Budgeted', value: `₹${campaigns.reduce((acc, c) => acc + (parseFloat(c.budget) || 0), 0).toLocaleString('en-IN')}`, icon: DollarSign, color: '#f59e0b' }
        ].filter(Boolean).map((stat, i) => (
          <div key={i} className="glass-card" style={{ padding: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '8px' }}>{stat.label}</p>
                <h3 style={{ fontSize: '24px', fontWeight: '800' }}>{stat.value}</h3>
              </div>
              <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: `${stat.color}15`, display: 'flex', alignItems: 'center', justifyContent: 'center', color: stat.color }}>
                <stat.icon size={24} />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="responsive-grid">
        {loading ? (
          <p>Loading campaigns...</p>
        ) : campaigns.length === 0 ? (
          <div className="glass-card" style={{ gridColumn: '1/-1', textAlign: 'center', padding: 'clamp(32px, 8vw, 80px) 20px' }}>
            <Megaphone size={48} style={{ margin: '0 auto 20px', opacity: 0.2, display: 'block' }} />
            <h3>No campaigns created yet</h3>
            <p style={{ color: 'var(--text-secondary)' }}>Click "New Campaign" to start your first marketing push.</p>
          </div>
        ) : campaigns.map(camp => (
          <article
            key={camp.id}
            className="glass-card"
            style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
              <div style={{ minWidth: 0 }}>
                <StatusBadge status={camp.status} />
                <h3 style={{ fontSize: '20px', fontWeight: '700', marginTop: '12px', marginBottom: '4px', overflowWrap: 'anywhere' }}>{camp.name}</h3>
                <p style={{ fontSize: '14px', color: 'var(--text-secondary)', minHeight: '40px' }}>{camp.description || 'No description provided.'}</p>
                {camp.default_pipeline_name && (
                  <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', overflowWrap: 'anywhere' }}>
                    Pipeline: <strong>{camp.default_pipeline_name}</strong>
                    {' - '}{camp.pipeline_stage_count ?? 0} {camp.pipeline_stage_count === 1 ? 'stage' : 'stages'}
                    {(camp.pipeline_campaign_count || 0) > 1 && (
                      <> - shared with {camp.pipeline_campaign_count - 1} other {camp.pipeline_campaign_count - 1 === 1 ? 'campaign' : 'campaigns'}</>
                    )}
                    {canMakeStages && camp.default_pipeline_id && (
                      <> - <Link to={`/settings/pipelines/${camp.default_pipeline_id}`} style={{ color: 'var(--brand-blue)', fontWeight: 600 }} aria-label={`Edit stages of ${camp.name}`}>Edit stages</Link></>
                    )}
                  </p>
                )}
              </div>
              <div style={{ display: 'flex', gap: '4px', flexShrink: 0, margin: '-10px -10px 0 0' }}>
                {canEdit && (
                  <button onClick={() => handleEdit(camp)} aria-label={`Edit ${camp.name}`} title="Edit campaign" style={{ ...iconButtonStyle, color: 'var(--text-secondary)' }}><Edit2 size={18} /></button>
                )}
                {canDelete && (
                  <button onClick={() => handleDelete(camp)} aria-label={`Delete ${camp.name}`} title="Delete campaign" style={{ ...iconButtonStyle, color: '#dc2626' }}><Trash2 size={18} /></button>
                )}
              </div>
            </div>

            {canMakeStages && (camp.pipeline_campaign_count || 0) > 1 && (
              <div className="rbac-banner rbac-banner--info" role="note" style={{ margin: 0, alignItems: 'center', flexWrap: 'wrap' }}>
                <Users size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span style={{ flex: '1 1 200px' }}>
                  Shared with {camp.pipeline_campaign_count - 1} other {camp.pipeline_campaign_count - 1 === 1 ? 'campaign' : 'campaigns'}.
                  {' '}Changes to its stages affect all of them.
                </span>
                <button type="button" className="btn-secondary" disabled={busyCopyId === camp.id} onClick={() => makeOwnCopy(camp)} style={{ minHeight: 36 }}>
                  {busyCopyId === camp.id ? 'Copying…' : 'Make its own copy'}
                </button>
              </div>
            )}
            {(camp.mismatched_lead_count || 0) > 0 && (
              <div className="rbac-banner rbac-banner--warning" role="note" style={{ margin: 0, alignItems: 'center', flexWrap: 'wrap' }}>
                <AlertTriangle size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span style={{ flex: '1 1 200px' }}>
                  {camp.mismatched_lead_count} {camp.mismatched_lead_count === 1 ? 'lead is' : 'leads are'} in another pipeline than this campaign.
                </span>
                {canChangePipeline && (
                  <button type="button" className="btn-secondary" style={{ minHeight: 36 }} onClick={() => setPipelineDialog({ campaign: camp, initialTarget: camp.default_pipeline_id })}>
                    Move them to {camp.default_pipeline_name}
                  </button>
                )}
              </div>
            )}

            <div style={{ display: 'flex', gap: '20px', borderTop: '1px solid var(--border-color)', paddingTop: '16px' }}>
              <button
                type="button"
                style={{ flex: 1, cursor: 'pointer', background: 'none', padding: 0, textAlign: 'left', minHeight: '44px' }}
                onClick={() => navigate(`/leads?campaign=${camp.id}`)}
                aria-label={`View ${camp.lead_count || 0} leads in ${camp.name}`}
              >
                <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Assigned Leads</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Target size={14} color="var(--brand-blue)" />
                  <span style={{ fontWeight: '700', borderBottom: '1px dashed var(--brand-blue)' }}>{camp.lead_count || 0}</span>
                </div>
              </button>
              {canSeeBudget && (
                <div style={{ flex: 1 }}>
                  <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '4px' }}>Budget Alloc.</p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <DollarSign size={14} color="#047857" />
                    <span style={{ fontWeight: '700' }}>${camp.budget}</span>
                  </div>
                </div>
              )}
            </div>

            <div style={{ marginTop: 'auto' }}>
              <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '8px' }}>Team Members</p>
              {camp.assigned_users_details && camp.assigned_users_details.length > 0 ? (
                <ul style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', listStyle: 'none', padding: 0, margin: 0 }}>
                  {camp.assigned_users_details.map(u => (
                    <li
                      key={u.id}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '3px 10px 3px 3px', borderRadius: '999px', background: 'var(--bg-tertiary)', fontSize: '12px', fontWeight: '600', color: 'var(--text-primary)', maxWidth: '100%' }}
                    >
                      <span aria-hidden="true" style={{ width: '22px', height: '22px', borderRadius: '50%', background: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '700', flexShrink: 0 }}>
                        {u.username?.[0]?.toUpperCase() || 'U'}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.username}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontStyle: 'italic' }}>Unassigned</span>
              )}
            </div>
          </article>
        ))}
      </div>

      {/* Modal */}
      <Dialog
        open={isModalOpen && !pipelineDialog}
        onClose={closeModal}
        title={editingCampaign ? 'Update Campaign' : 'Configure New Campaign'}
        maxWidth={600}
        footer={
          <div style={{ display: 'flex', gap: '12px', width: '100%' }}>
            <button type="button" onClick={closeModal} disabled={saving} className="btn-secondary" style={{ flex: 1, minHeight: '44px', justifyContent: 'center' }}>Cancel</button>
            <button type="submit" form="campaign-form" disabled={saving} aria-busy={saving} className="btn-primary" style={{ flex: 2, minHeight: '44px', justifyContent: 'center', opacity: saving ? 0.7 : 1 }}>
              {saving ? 'Saving…' : editingCampaign ? 'Save Changes' : 'Create Campaign'}
            </button>
          </div>
        }
      >
        <form id="campaign-form" onSubmit={handleSubmit}>
          <fieldset disabled={saving} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div>
              <label htmlFor="camp-name" style={labelStyle}>Campaign Name</label>
              <input
                id="camp-name"
                required className="glass-input" placeholder="e.g. Summer 2024 Retargeting"
                value={formData.name} onChange={e => setFormData({ ...formData, name: e.target.value })}
              />
            </div>

            <div>
              <label htmlFor="camp-desc" style={labelStyle}>Description</label>
              <textarea
                id="camp-desc"
                className="glass-input" placeholder="Goal of this campaign..." style={{ minHeight: '80px' }}
                value={formData.description} onChange={e => setFormData({ ...formData, description: e.target.value })}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '16px' }}>
              <div>
                <label htmlFor="camp-status" style={labelStyle}>Status</label>
                <select id="camp-status" className="glass-input" value={formData.status} onChange={e => setFormData({ ...formData, status: e.target.value })}>
                  <option value="planned">Planned</option>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              <div>
                <label htmlFor="camp-budget" style={labelStyle}>Budget ($)</label>
                <input
                  id="camp-budget"
                  type="number" min="0" inputMode="decimal" className="glass-input"
                  value={formData.budget} onChange={e => setFormData({ ...formData, budget: e.target.value })}
                />
              </div>
            </div>

            <CampaignPipelineSection
              choice={choice}
              onChange={patchChoice}
              pipelines={pipelines}
              defaultPipeline={defaultPipeline}
              canMakeNew={canMakeStages}
              campaignName={formData.name}
              disabled={saving}
              fixed={pipelineLocked ? {
                name: editingCampaign.default_pipeline_name,
                leadCount: editingCampaign.lead_count,
                onChangePipeline: canChangePipeline ? () => setPipelineDialog({ campaign: editingCampaign }) : null,
              } : null}
            />

            <div role="group" aria-labelledby="camp-team-label">
              <span id="camp-team-label" style={labelStyle}>Assign Team Members</span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '12px', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
                {users.length === 0 && <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>No users available</span>}
                {users.map(u => {
                  const selected = formData.assigned_users.includes(u.id);
                  return (
                    <button
                      type="button"
                      key={u.id}
                      aria-pressed={selected}
                      onClick={() => toggleAssignedUser(u.id)}
                      style={{
                        padding: '8px 14px', minHeight: '36px', borderRadius: '20px', fontSize: '13px', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', gap: '6px',
                        border: `1px solid ${selected ? 'var(--brand-blue)' : 'var(--border-color)'}`,
                        background: selected ? 'var(--brand-blue)' : 'var(--bg-tertiary)',
                        color: selected ? 'white' : 'var(--text-primary)',
                        transition: 'background 0.2s ease'
                      }}
                    >
                      {u.username} {selected && <Check size={12} aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <label htmlFor="collect_demographics" style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '4px 0', fontSize: '13px', fontWeight: '600', cursor: 'pointer', userSelect: 'none' }}>
              <input
                type="checkbox"
                id="collect_demographics"
                checked={formData.collect_demographics}
                onChange={e => setFormData({ ...formData, collect_demographics: e.target.checked })}
                style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: 'var(--brand-blue)', flexShrink: 0 }}
              />
              Collect Student Demographics (Age, Place, Qualification)
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '16px' }}>
              <div>
                <label htmlFor="camp-start" style={labelStyle}>Start Date</label>
                <input
                  id="camp-start"
                  type="date" className="glass-input"
                  value={formData.start_date} onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="camp-end" style={labelStyle}>End Date</label>
                <input
                  id="camp-end"
                  type="date" className="glass-input" min={formData.start_date || undefined}
                  value={formData.end_date} onChange={e => setFormData({ ...formData, end_date: e.target.value })}
                />
              </div>
            </div>
          </fieldset>
        </form>
      </Dialog>

      {pipelineDialog && (
        <CampaignPipelineDialog
          campaign={pipelineDialog.campaign}
          initialTarget={pipelineDialog.initialTarget}
          onDone={() => closePipelineDialog(false)}
          onCancel={() => closePipelineDialog(true)}
        />
      )}
    </div>
  );
};

export default Campaigns;
