import React, { useState, useEffect } from 'react';
import { Plus, Zap, Trash2, Edit3, ChevronRight } from 'lucide-react';
import api from '../api/client';
import { asList } from '../api/lists';
import { hasSeveralPipelines, stageLabel } from '../api/pipelines';
import { toast } from 'react-hot-toast';
import Dialog from '../components/ui/Dialog';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';


const emptyForm = () => ({
  name: '',
  trigger_type: 'stage_change',
  trigger_value: '',
  action_type: 'update_stage',
  action_data: {},
  is_active: true
});

const labelStyle = { display: 'block', marginBottom: '8px', fontSize: 'var(--font-sm)', fontWeight: '700', color: 'var(--text-secondary)' };

const WorkflowSettings = () => {
  const [workflows, setWorkflows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingWorkflow, setEditingWorkflow] = useState(null);
  const [stages, setStages] = useState([]);
  const severalPipelines = hasSeveralPipelines(stages);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState(null); // workflow currently being toggled/deleted

  const [formData, setFormData] = useState(emptyForm);
  const { can } = useAuth();
  const canManage = can('settings.workflows');

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    if (canManage) {
      fetchWorkflows();
      fetchStages();
    } else {
      setLoading(false);
    }
    return () => window.removeEventListener('resize', handleResize);
  }, [canManage]);

  const fetchWorkflows = async () => {
    try {
      const res = await api.get('workflows/');
      setWorkflows(asList(res.data));
    } catch {
      toast.error('Failed to fetch workflows');
    } finally {
      setLoading(false);
    }
  };

  const fetchStages = async () => {
    try {
      const res = await api.get('stages/');
      setStages(asList(res.data));
    } catch (err) {
      console.error(err);
    }
  };

  const resetForm = () => {
    setFormData(emptyForm());
    setEditingWorkflow(null);
  };

  const openCreate = () => {
    resetForm();
    setIsModalOpen(true);
  };

  const openEdit = (wf) => {
    setEditingWorkflow(wf);
    setFormData({ ...emptyForm(), ...wf, action_data: { ...(wf.action_data || {}) } });
    setIsModalOpen(true);
  };

  const closeModal = () => {
    if (saving) return;
    setIsModalOpen(false);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (editingWorkflow) {
        await api.put(`workflows/${editingWorkflow.id}/`, formData);
        toast.success('Workflow updated');
      } else {
        await api.post('workflows/', formData);
        toast.success('Workflow created');
      }
      setIsModalOpen(false);
      fetchWorkflows();
      resetForm();
    } catch (err) {
      const data = err.response?.data;
      const detail = data && typeof data === 'object' ? (data.detail || Object.values(data).flat()[0]) : null;
      toast.error(detail ? `Error saving workflow: ${detail}` : 'Error saving workflow');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (wf) => {
    const ok = await confirmDialog({
      title: 'Delete workflow?',
      message: `"${wf.name}" will stop running and be removed permanently.`,
      confirmText: 'Delete workflow',
      danger: true
    });
    if (!ok) return;
    setBusyId(wf.id);
    try {
      await api.delete(`workflows/${wf.id}/`);
      toast.success('Workflow deleted');
      fetchWorkflows();
    } catch {
      toast.error('Error deleting workflow');
    } finally {
      setBusyId(null);
    }
  };

  const toggleStatus = async (workflow) => {
    setBusyId(workflow.id);
    try {
      await api.patch(`workflows/${workflow.id}/`, { is_active: !workflow.is_active });
      toast.success(workflow.is_active ? 'Automation paused' : 'Automation resumed');
      fetchWorkflows();
    } catch {
      toast.error('Error updating status');
    } finally {
      setBusyId(null);
    }
  };

  const renderWorkflowCards = () => (
    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(min(400px, 100%), 1fr))',
      gap: '20px'
    }}>
      {workflows.map(wf => {
        const busy = busyId === wf.id;
        const actionData = wf.action_data || {};
        return (
          <article key={wf.id} className="glass-card" aria-labelledby={`wf-${wf.id}-name`} style={{
            padding: '24px',
            borderLeft: wf.is_active ? '4px solid var(--success)' : '4px solid var(--border-strong)',
            position: 'relative'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                <div style={{
                  width: '40px',
                  height: '40px',
                  background: wf.is_active ? 'var(--success-soft)' : 'var(--bg-tertiary)',
                  borderRadius: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}>
                  <Zap size={22} color={wf.is_active ? 'var(--success-text)' : 'var(--text-tertiary)'} aria-hidden="true" />
                </div>
                <div style={{ minWidth: 0 }}>
                  <h3 id={`wf-${wf.id}-name`} style={{ fontWeight: '700', fontSize: '16px', margin: 0, color: 'var(--text-primary)' }}>{wf.name}</h3>
                  <span style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>
                    Created {new Date(wf.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>
              <span style={{
                padding: '4px 12px',
                borderRadius: '20px',
                fontSize: 'var(--font-xs)',
                fontWeight: '800',
                background: wf.is_active ? '#dcfce7' : 'var(--bg-tertiary)',
                color: wf.is_active ? '#166534' : 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                flexShrink: 0
              }}>
                <span aria-hidden="true" style={{ width: '6px', height: '6px', borderRadius: '50%', background: wf.is_active ? 'var(--success)' : 'var(--text-tertiary)' }}></span>
                {wf.is_active ? 'ACTIVE' : 'PAUSED'}
              </span>
            </div>

            <div style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '12px',
              marginBottom: '24px',
              background: 'var(--bg-primary)',
              padding: '16px',
              borderRadius: '12px',
              border: '1px dashed var(--border-color)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--accent-primary)', flexShrink: 0 }}></span>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '800' }}>When...</span>
                  <div style={{ fontSize: 'var(--font-sm)', fontWeight: '600' }}>
                    {wf.trigger_type === 'stage_change' ? 'Stage moves to ' : wf.trigger_type === 'lead_created' ? 'A new lead is ' : 'Lead is '}
                    <span style={{ color: 'var(--accent-primary)' }}>
                      {wf.trigger_type === 'stage_change' ? ((stages.find(s => s.id == wf.trigger_value) ? stageLabel(stages.find(s => s.id == wf.trigger_value), severalPipelines) : 'Any Stage')) : wf.trigger_type === 'lead_created' ? 'Created' : 'Inactive'}
                    </span>
                  </div>
                </div>
              </div>

              <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', margin: '-4px 0', opacity: 0.4 }}>
                <ChevronRight size={16} style={{ transform: 'rotate(90deg)' }} />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <span aria-hidden="true" style={{ width: '8px', height: '8px', borderRadius: '50%', background: 'var(--success)', flexShrink: 0 }}></span>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase', fontWeight: '800' }}>Then...</span>
                  <div style={{ fontSize: 'var(--font-sm)', fontWeight: '600' }}>
                    {wf.action_type === 'update_stage' ? 'Update stage to ' : wf.action_type === 'create_task' ? 'Create follow-up: ' : 'Send alert'}
                    <span style={{ color: 'var(--success-text)' }}>
                      {wf.action_type === 'update_stage' ? ((stages.find(s => s.id == actionData.stage_id) ? stageLabel(stages.find(s => s.id == actionData.stage_id), severalPipelines) : 'Next Stage')) : wf.action_type === 'create_task' ? actionData.note : ''}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => toggleStatus(wf)}
                disabled={busy}
                className="btn-secondary"
                style={{ flex: '1.5 1 160px', fontSize: 'var(--font-sm)' }}
              >
                {wf.is_active ? 'Pause Automation' : 'Resume Automation'}
              </button>
              <button
                type="button"
                onClick={() => openEdit(wf)}
                disabled={busy}
                className="btn-secondary"
                style={{ flex: '1 1 90px', fontSize: 'var(--font-sm)' }}
              >
                <Edit3 size={15} aria-hidden="true" /> Edit
              </button>
              <button
                type="button"
                onClick={() => handleDelete(wf)}
                disabled={busy}
                className="btn-secondary"
                aria-label={`Delete workflow ${wf.name}`}
                title="Delete workflow"
                style={{ color: 'var(--danger-text)', padding: '10px 12px' }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );

  if (!canManage) {
    return (
      <div className="page-container">
        <div className="glass-card" role="alert" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <h1 style={{ fontSize: '22px', marginBottom: '8px' }}>No access</h1>
          <p style={{ color: 'var(--text-secondary)' }}>You don't have permission to manage workflows. Ask an administrator if you need it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <header className="page-header-responsive" style={{ marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: isMobile ? 'var(--font-2xl)' : 'var(--font-3xl)', marginBottom: '4px' }}>Workflows</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-md)' }}>Automate repetitive tasks with workflow rules.</p>
        </div>
        <button type="button" onClick={openCreate} className="btn-primary">
          <Plus size={20} aria-hidden="true" /> New Workflow
        </button>
      </header>

      {loading ? (
        <div aria-busy="true" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(400px, 100%), 1fr))', gap: '20px' }}>
          <span className="sr-only" role="status">Loading automations…</span>
          {[0, 1].map(i => <span key={i} className="skeleton" style={{ height: '260px' }} aria-hidden="true" />)}
        </div>
      ) : workflows.length === 0 ? (
        <div className="glass-card" style={{ textAlign: 'center', padding: '60px 24px' }}>
          <Zap size={48} aria-hidden="true" style={{ color: 'var(--text-tertiary)', marginBottom: '16px' }} />
          <p style={{ fontWeight: '700', marginBottom: '4px' }}>No workflows defined yet</p>
          <p style={{ color: 'var(--text-secondary)', marginBottom: '16px' }}>Create a rule to move leads or schedule follow-ups automatically.</p>
          <button type="button" className="btn-primary" onClick={openCreate}><Plus size={16} aria-hidden="true" /> New Workflow</button>
        </div>
      ) : (
        renderWorkflowCards()
      )}

      <Dialog
        open={isModalOpen}
        onClose={closeModal}
        title={editingWorkflow ? 'Edit Workflow' : 'New Workflow'}
        maxWidth={520}
        closeOnBackdrop={!saving}
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={closeModal} disabled={saving}>Cancel</button>
            <button type="submit" form="workflow-form" className="btn-primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save Rule'}
            </button>
          </>
        )}
      >
        <form id="workflow-form" onSubmit={handleSubmit}>
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="wf-name" style={labelStyle}>Workflow name</label>
            <input
              id="wf-name"
              type="text"
              className="glass-input"
              required
              value={formData.name}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
              placeholder="e.g., Auto-follow up on New Lead"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '20px', marginBottom: '20px' }}>
            <div style={{ flex: 1 }}>
              <label htmlFor="wf-trigger" style={labelStyle}>Trigger</label>
              <select
                id="wf-trigger"
                className="glass-input"
                value={formData.trigger_type}
                onChange={e => setFormData({ ...formData, trigger_type: e.target.value })}
              >
                <option value="lead_created">Lead Created</option>
                <option value="stage_change">Stage Changed</option>
              </select>
            </div>
            {formData.trigger_type === 'stage_change' && (
              <div style={{ flex: 1 }}>
                <label htmlFor="wf-trigger-stage" style={labelStyle}>To stage</label>
                <select
                  id="wf-trigger-stage"
                  className="glass-input"
                  value={formData.trigger_value || ''}
                  onChange={e => setFormData({ ...formData, trigger_value: e.target.value })}
                >
                  <option value="">Any Stage</option>
                  {stages.map(s => <option key={s.id} value={s.id}>{stageLabel(s, severalPipelines)}</option>)}
                </select>
              </div>
            )}
          </div>

          <fieldset style={{ marginBottom: '24px', padding: '16px', background: 'var(--accent-soft)', borderRadius: '12px', border: '1px solid #bfdbfe' }}>
            <legend className="sr-only">Automated action</legend>
            <label htmlFor="wf-action" style={{ ...labelStyle, marginBottom: '12px' }}>Automated action</label>
            <select
              id="wf-action"
              className="glass-input"
              style={{ marginBottom: '16px' }}
              value={formData.action_type}
              onChange={e => setFormData({ ...formData, action_type: e.target.value })}
            >
              <option value="update_stage">Update Stage</option>
              <option value="create_task">Create Task/Reminder</option>
            </select>

            {formData.action_type === 'update_stage' && (
              <>
                <label htmlFor="wf-target-stage" className="sr-only">Target stage</label>
                <select
                  id="wf-target-stage"
                  className="glass-input"
                  value={formData.action_data.stage_id || ''}
                  onChange={e => setFormData({ ...formData, action_data: { ...formData.action_data, stage_id: e.target.value } })}
                >
                  <option value="">Select Target Stage</option>
                  {stages.map(s => <option key={s.id} value={s.id}>{stageLabel(s, severalPipelines)}</option>)}
                </select>
              </>
            )}

            {formData.action_type === 'create_task' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <label htmlFor="wf-task-note" className="sr-only">Task note</label>
                <input
                  id="wf-task-note"
                  type="text"
                  className="glass-input"
                  placeholder="Task Note"
                  value={formData.action_data.note || ''}
                  onChange={e => setFormData({ ...formData, action_data: { ...formData.action_data, note: e.target.value } })}
                />
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <label htmlFor="wf-delay" style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>Delay:</label>
                  <input
                    id="wf-delay"
                    type="number"
                    min="0"
                    inputMode="numeric"
                    className="glass-input"
                    style={{ width: '96px' }}
                    placeholder="0"
                    value={formData.action_data.delay_hours ?? ''}
                    onChange={e => {
                      const parsed = parseInt(e.target.value, 10);
                      setFormData({ ...formData, action_data: { ...formData.action_data, delay_hours: Number.isNaN(parsed) ? undefined : parsed } });
                    }}
                  />
                  <span style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>hours</span>
                </div>
              </div>
            )}
          </fieldset>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <input
              type="checkbox"
              id="workflow-active"
              checked={formData.is_active}
              onChange={e => setFormData({ ...formData, is_active: e.target.checked })}
              style={{ width: '18px', height: '18px', cursor: 'pointer' }}
            />
            <label htmlFor="workflow-active" style={{ fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>Active / Published</label>
          </div>
        </form>
      </Dialog>
    </div>
  );
};

export default WorkflowSettings;
