import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Plus, Trash2, Save, X, Edit2, ArrowUp, ArrowDown } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { pipelinesApi } from '../api/pipelines';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';

// Stage types (spec §7). All stage rules come from the type, never from the stage name.
const STAGE_KINDS = [
    { value: 'open', label: 'Open', help: 'Normal working stage. Reps move leads through open stages in order.', color: '#475569', bg: '#f1f5f9' },
    { value: 'won', label: 'Won / Enrolled', help: 'The lead enrolled. Counts as a conversion in reports.', color: '#166534', bg: '#dcfce7' },
    { value: 'lost', label: 'Lost', help: 'Exit type: a reason is required and follow-ups are blocked for reps. Hidden from users without the “See & revive Lost / Next-intake / Domestic leads” permission.', color: '#991b1b', bg: '#fee2e2' },
    { value: 'next_intake', label: 'Next intake', help: 'Exit type: a reason is required and follow-ups are blocked for reps. Hidden from users without the “See & revive Lost / Next-intake / Domestic leads” permission.', color: '#92400e', bg: '#fef3c7' },
    { value: 'handoff', label: 'Handoff to Paperwork', help: 'The moment a lead enters this stage, Sales hands it to Paperwork: the Sales owner is released and Sales loses access. Set the team to Paperwork.', color: '#115e59', bg: '#ccfbf1' },
    { value: 'closed', label: 'Class started (closed)', help: 'The admission is complete. The lead is locked: only an Admin can still change it.', color: '#3730a3', bg: '#e0e7ff' },
    { value: 'domestic', label: 'Domestic', help: 'Exit type: a reason is required and follow-ups are blocked for reps. Stays visible to everyone who can see the lead.', color: '#1e40af', bg: '#dbeafe' },
];
const kindInfo = (kind) => STAGE_KINDS.find(k => k.value === kind) || STAGE_KINDS[0];

const KindBadge = ({ kind }) => {
    const info = kindInfo(kind);
    return (
        <span title={info.help} style={{ fontSize: '11px', color: info.color, background: info.bg, padding: '2px 8px', borderRadius: '10px', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
            {info.label}
        </span>
    );
};

// "Stage type" select with a one-line explanation of the chosen type
const StageKindField = ({ id, value, onChange }) => (
    <div>
        <label htmlFor={id} style={labelStyle}>Stage type</label>
        <select id={id} className="glass-input" value={value || 'open'} onChange={e => onChange(e.target.value)} aria-describedby={`${id}-help`}>
            {STAGE_KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <p id={`${id}-help`} style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 }}>
            {kindInfo(value).help}
        </p>
    </div>
);

// "Team" = who works the stage. (In the API this old field is still called `pipeline`; a real pipeline is `pipeline_id`.)
const TEAMS = [
    { value: 'none', label: 'Anyone (not tied to a team)', short: 'Anyone', help: 'Every role whose lead access covers the lead can see it.' },
    { value: 'sales', label: 'Sales team', short: 'Sales team', help: 'Worked by the Sales team. Hidden from Paperwork-only roles.' },
    { value: 'paperwork', label: 'Paperwork team', short: 'Paperwork team', help: 'Worked by the Paperwork team. Hidden from Sales-only roles.' },
];

// "Team" select: which team works leads in this stage
const StageTeamField = ({ id, value, onChange }) => (
    <div>
        <label htmlFor={id} style={labelStyle}>Team</label>
        <select id={id} className="glass-input" value={value || 'none'} onChange={e => onChange(e.target.value)}>
            {TEAMS.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 }}>
            {(TEAMS.find(t => t.value === (value || 'none')) || TEAMS[0]).help}
        </p>
    </div>
);

// The seven steps a student sees (Phase 6). Must match STUDENT_STEPS in backend/leads/portal.py.
const STUDENT_STEP_NAMES = ['Counseling', 'Course & College', 'Documents', 'Application', 'Offer Letter', 'Fee / Seat Confirmed', 'Classes Started'];

const DEFAULT_STAGE = { name: '', color: '#2563eb', is_final: false, probability: 50, kind: 'open', pipeline: 'none' };


const errorMessage = (err, fallback) => {
    const data = err?.response?.data;
    if (!data) return fallback;
    if (typeof data === 'string') return fallback;
    const first = data.detail || Object.values(data).flat()[0];
    return first ? `${fallback}: ${first}` : fallback;
};

// Keep probability a whole number between 0 and 100
const normaliseProbability = (value) => {
    const n = parseInt(value, 10);
    if (Number.isNaN(n)) return 0;
    return Math.min(100, Math.max(0, n));
};

const labelStyle = { display: 'block', fontSize: 'var(--font-xs)', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.04em' };

/**
 * The stages of ONE pipeline (shown as the Stages tab of Settings > Pipelines > <pipeline>).
 * `onChanged` tells the page around it that something changed (so the health warnings and counts refresh).
 */
const LeadStageSettings = ({ pipelineId, onChanged }) => {
    const { can } = useAuth();
    const canManageStages = can('settings.stages');
    const [stages, setStages] = useState([]);
    const [loading, setLoading] = useState(true);
    const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
    const [isAdding, setIsAdding] = useState(false);
    const [newStage, setNewStage] = useState(DEFAULT_STAGE);
    const [editingStage, setEditingStage] = useState(null);
    const [editFormData, setEditFormData] = useState(DEFAULT_STAGE);
    const [saving, setSaving] = useState(false);
    const [deletingId, setDeletingId] = useState(null);

    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    const fetchStages = useCallback(async () => {
        try {
            const list = await pipelinesApi.stages(pipelineId);
            setStages([...list].sort((a, b) => (a.order - b.order) || (a.id - b.id)));
        } catch (err) {
            console.error(err);
            toast.error('Failed to load stages');
        } finally {
            setLoading(false);
        }
    }, [pipelineId]);

    // The page around this one gives it key={pipelineId}, so a different pipeline starts with a clean screen
    useEffect(() => {
        fetchStages();
    }, [fetchStages]);

    // Reload this list and tell the page around it
    const refresh = () => { fetchStages(); onChanged?.(); };

    const handleAddStage = async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
            const nextOrder = stages.reduce((max, s) => Math.max(max, s.order || 0), 0) + 1;
            await api.post('stages/', { ...newStage, pipeline_id: pipelineId, probability: normaliseProbability(newStage.probability), order: nextOrder });
            toast.success(`Stage "${newStage.name}" added`);
            setNewStage(DEFAULT_STAGE);
            setIsAdding(false);
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not add stage'));
        } finally {
            setSaving(false);
        }
    };

    const handleUpdateStage = async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
            await api.patch(`stages/${editingStage}/`, { ...editFormData, student_step: editFormData.student_step ? Number(editFormData.student_step) : null, probability: normaliseProbability(editFormData.probability) });
            toast.success('Stage updated');
            setEditingStage(null);
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not update stage'));
        } finally {
            setSaving(false);
        }
    };

    const startEditing = (stage) => {
        setEditingStage(stage.id);
        setEditFormData({
            name: stage.name,
            color: stage.color || DEFAULT_STAGE.color,
            is_final: stage.is_final,
            probability: stage.probability,
            kind: stage.kind || 'open',
            pipeline: stage.pipeline || 'none',
            partner_label: stage.partner_label || '',
            student_label: stage.student_label || '',
            student_step: stage.student_step || ''
        });
    };

    // Move a stage one place up or down: the stages are renumbered 1, 2, 3 ... in their new order
    const moveStage = async (index, direction) => {
        const target = index + direction;
        if (target < 0 || target >= stages.length || saving) return;
        const next = [...stages];
        [next[index], next[target]] = [next[target], next[index]];
        setSaving(true);
        try {
            await Promise.all(next.map((s, i) => (s.order === i + 1 ? null : api.patch(`stages/${s.id}/`, { order: i + 1 }))).filter(Boolean));
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not change the order'));
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (stage) => {
        const ok = await confirmDialog({
            title: `Delete stage "${stage.name}"?`,
            message: 'A stage that still has leads cannot be deleted. This cannot be undone.',
            confirmText: 'Delete stage',
            danger: true
        });
        if (!ok) return;
        setDeletingId(stage.id);
        try {
            await api.delete(`stages/${stage.id}/`);
            toast.success('Stage deleted');
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not delete stage'));
        } finally {
            setDeletingId(null);
        }
    };

    return (
        <div>
            <header className="page-header-responsive" style={{ marginBottom: '16px' }}>
                <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-md)', margin: 0 }}>
                    The steps a lead goes through in this pipeline, in order. Each stage&apos;s type decides its rules; its team decides who works it.
                </p>
                {canManageStages && !isAdding && (
                    <button type="button" className="btn-primary" onClick={() => setIsAdding(true)}>
                        <Plus size={20} aria-hidden="true" /> Add Stage
                    </button>
                )}
            </header>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {canManageStages && isAdding && (
                    <motion.section
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        className="glass-card"
                        aria-labelledby="add-stage-heading"
                        style={{ border: '1px solid var(--accent-primary)', padding: isMobile ? '20px' : '24px' }}
                    >
                        <h2 id="add-stage-heading" className="sr-only">Add stage</h2>
                        <form onSubmit={handleAddStage} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div>
                                <label htmlFor="new-stage-name" style={labelStyle}>Stage name</label>
                                <input
                                    id="new-stage-name"
                                    autoFocus
                                    className="glass-input"
                                    placeholder="e.g., Counselling Done"
                                    value={newStage.name}
                                    onChange={e => setNewStage({ ...newStage, name: e.target.value })}
                                    required
                                />
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: '16px' }}>
                                <div>
                                    <label htmlFor="new-stage-probability" style={labelStyle}>Probability (%)</label>
                                    <input
                                        id="new-stage-probability"
                                        type="number"
                                        inputMode="numeric"
                                        className="glass-input"
                                        value={newStage.probability}
                                        onChange={e => setNewStage({ ...newStage, probability: e.target.value })}
                                        min="0" max="100"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="new-stage-color" style={labelStyle}>Colour</label>
                                    <input
                                        id="new-stage-color"
                                        type="color"
                                        value={newStage.color}
                                        onChange={e => setNewStage({ ...newStage, color: e.target.value })}
                                        style={{ width: '100%', height: '44px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-sm)', background: 'none', cursor: 'pointer' }}
                                    />
                                </div>
                            </div>

                            <StageKindField id="new-stage-kind" value={newStage.kind} onChange={kind => setNewStage({ ...newStage, kind })} />
                            <StageTeamField id="new-stage-team" value={newStage.pipeline} onChange={pipeline => setNewStage({ ...newStage, pipeline })} />

                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'var(--accent-soft)', padding: '12px', borderRadius: '8px' }}>
                                <input
                                    type="checkbox"
                                    id="is_final"
                                    checked={newStage.is_final}
                                    onChange={e => setNewStage({ ...newStage, is_final: e.target.checked })}
                                    style={{ width: '18px', height: '18px' }}
                                />
                                <label htmlFor="is_final" style={{ fontSize: '14px', fontWeight: '600' }}>Mark as Won/Lost (Final Stage)</label>
                            </div>

                            <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
                                <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={saving}>
                                    <Save size={18} aria-hidden="true" /> {saving ? 'Saving…' : 'Save Stage'}
                                </button>
                                <button type="button" className="btn-secondary" onClick={() => setIsAdding(false)} disabled={saving}>
                                    <X size={18} aria-hidden="true" /> Cancel
                                </button>
                            </div>
                        </form>
                    </motion.section>
                )}

                {loading ? (
                    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        <span className="sr-only" role="status">Loading stages…</span>
                        {[0, 1, 2, 3].map(i => <span key={i} className="skeleton" style={{ height: '72px' }} aria-hidden="true" />)}
                    </div>
                ) : stages.length === 0 ? (
                    <div className="glass-card" style={{ textAlign: 'center', padding: '60px 24px' }}>
                        <p style={{ fontWeight: '700', marginBottom: '4px' }}>No stages defined yet</p>
                        <p style={{ color: 'var(--text-secondary)' }}>Add the first stage of this pipeline.</p>
                    </div>
                ) : (
                    <ol style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                        {stages.map((stage, index) => (
                            <li key={stage.id}>
                                {canManageStages && editingStage === stage.id ? (
                                    <motion.section
                                        initial={{ opacity: 0, y: -10 }}
                                        animate={{ opacity: 1, y: 0 }}
                                        className="glass-card"
                                        aria-labelledby={`edit-stage-${stage.id}-heading`}
                                        style={{ border: '1px solid var(--accent-primary)', padding: '20px' }}
                                    >
                                        <form onSubmit={handleUpdateStage} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <h2 id={`edit-stage-${stage.id}-heading`} style={{ fontSize: '14px', fontWeight: '700', color: 'var(--accent-primary)' }}>Edit stage</h2>
                                                <button
                                                    type="button"
                                                    className="icon-btn"
                                                    onClick={() => setEditingStage(null)}
                                                    aria-label="Cancel editing"
                                                    disabled={saving}
                                                >
                                                    <X size={18} aria-hidden="true" />
                                                </button>
                                            </div>

                                            <div>
                                                <label htmlFor={`edit-name-${stage.id}`} style={labelStyle}>Stage name</label>
                                                <input
                                                    id={`edit-name-${stage.id}`}
                                                    className="glass-input"
                                                    value={editFormData.name}
                                                    onChange={e => setEditFormData({ ...editFormData, name: e.target.value })}
                                                    required
                                                    autoFocus
                                                />
                                            </div>

                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: '16px' }}>
                                                <div>
                                                    <label htmlFor={`edit-probability-${stage.id}`} style={labelStyle}>Probability (%)</label>
                                                    <input
                                                        id={`edit-probability-${stage.id}`}
                                                        type="number"
                                                        inputMode="numeric"
                                                        min="0" max="100"
                                                        className="glass-input"
                                                        value={editFormData.probability}
                                                        onChange={e => setEditFormData({ ...editFormData, probability: e.target.value })}
                                                    />
                                                </div>
                                                <div>
                                                    <label htmlFor={`edit-color-${stage.id}`} style={labelStyle}>Colour</label>
                                                    <input
                                                        id={`edit-color-${stage.id}`}
                                                        type="color"
                                                        value={editFormData.color}
                                                        onChange={e => setEditFormData({ ...editFormData, color: e.target.value })}
                                                        style={{ width: '100%', height: '44px', border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-sm)', background: 'none', cursor: 'pointer' }}
                                                    />
                                                </div>
                                            </div>

                                            <StageKindField id={`edit-kind-${stage.id}`} value={editFormData.kind} onChange={kind => setEditFormData({ ...editFormData, kind })} />
                                            <StageTeamField id={`edit-team-${stage.id}`} value={editFormData.pipeline} onChange={pipeline => setEditFormData({ ...editFormData, pipeline })} />
                                            <div style={{ display: 'grid', gap: '10px', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                                                <div>
                                                    <label htmlFor={`edit-plabel-${stage.id}`} className="ui-label">Words partners see</label>
                                                    <input id={`edit-plabel-${stage.id}`} className="glass-input" maxLength={60} placeholder="e.g. Under Paperwork (blank = automatic)" value={editFormData.partner_label} onChange={e => setEditFormData({ ...editFormData, partner_label: e.target.value })} />
                                                </div>
                                                <div>
                                                    <label htmlFor={`edit-slabel-${stage.id}`} className="ui-label">Words students see</label>
                                                    <input id={`edit-slabel-${stage.id}`} className="glass-input" maxLength={60} placeholder="blank = automatic" value={editFormData.student_label} onChange={e => setEditFormData({ ...editFormData, student_label: e.target.value })} />
                                                </div>
                                                <div>
                                                    <label htmlFor={`edit-sstep-${stage.id}`} className="ui-label">Student tracker step</label>
                                                    <select id={`edit-sstep-${stage.id}`} className="glass-input" value={editFormData.student_step} onChange={e => setEditFormData({ ...editFormData, student_step: e.target.value })}>
                                                        <option value="">Automatic</option>
                                                        {STUDENT_STEP_NAMES.map((name, i) => <option key={name} value={i + 1}>{i + 1}. {name}</option>)}
                                                    </select>
                                                </div>
                                            </div>

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <input
                                                    type="checkbox"
                                                    id={`edit_final_${stage.id}`}
                                                    checked={editFormData.is_final}
                                                    onChange={e => setEditFormData({ ...editFormData, is_final: e.target.checked })}
                                                    style={{ width: '18px', height: '18px' }}
                                                />
                                                <label htmlFor={`edit_final_${stage.id}`} style={{ fontSize: '14px' }}>Mark as Final Stage</label>
                                            </div>

                                            <button type="submit" className="btn-primary" disabled={saving}>
                                                <Save size={18} aria-hidden="true" /> {saving ? 'Saving…' : 'Update Stage'}
                                            </button>
                                        </form>
                                    </motion.section>
                                ) : (
                                    <div className="glass-card" style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', gap: '16px', padding: '16px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', flex: 1, minWidth: 0 }}>
                                            <span aria-hidden="true" style={{ width: '16px', height: '16px', borderRadius: '50%', background: stage.color, flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(15, 23, 42, 0.15)' }}></span>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: '700', fontSize: '16px' }}>{stage.name}</span>
                                                    <KindBadge kind={stage.kind} />{stage.pipeline && stage.pipeline !== 'none' && (
                                                        <span style={{ fontSize: '11px', marginLeft: '6px', color: 'var(--text-secondary)', fontWeight: 700, textTransform: 'uppercase' }}>{(TEAMS.find(t => t.value === stage.pipeline) || {}).short || stage.pipeline}</span>
                                                    )}
                                                    {stage.is_final && <span style={{ fontSize: '11px', color: '#166534', background: '#dcfce7', padding: '2px 8px', borderRadius: '10px', fontWeight: '800' }}>FINAL</span>}
                                                </div>
                                                <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', marginTop: '2px' }}>Step {index + 1}</div>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: isMobile ? '1px solid var(--border-color)' : 'none', paddingTop: isMobile ? '12px' : '0' }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', textAlign: isMobile ? 'left' : 'right', minWidth: isMobile ? '0' : '80px' }}>
                                                <div style={{ fontWeight: '800', fontSize: '15px', color: 'var(--accent-primary)' }}>{stage.probability}%</div>
                                                <div style={{ fontSize: '11px', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Probability</div>
                                            </div>
                                            {canManageStages && (
                                            <div style={{ display: 'flex', gap: '8px', marginLeft: '16px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => moveStage(index, -1)}
                                                    disabled={saving || index === 0}
                                                    aria-label={`Move stage ${stage.name} up`}
                                                    title="Move up"
                                                    className="icon-btn"
                                                    style={{ padding: '10px' }}
                                                >
                                                    <ArrowUp size={18} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => moveStage(index, 1)}
                                                    disabled={saving || index === stages.length - 1}
                                                    aria-label={`Move stage ${stage.name} down`}
                                                    title="Move down"
                                                    className="icon-btn"
                                                    style={{ padding: '10px' }}
                                                >
                                                    <ArrowDown size={18} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => startEditing(stage)}
                                                    aria-label={`Edit stage ${stage.name}`}
                                                    title="Edit stage"
                                                    className="icon-btn"
                                                    style={{ color: 'var(--accent-primary)', background: 'var(--accent-soft)', padding: '10px' }}
                                                >
                                                    <Edit2 size={18} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(stage)}
                                                    disabled={deletingId === stage.id}
                                                    aria-label={`Delete stage ${stage.name}`}
                                                    title="Delete stage"
                                                    className="icon-btn"
                                                    style={{ color: 'var(--danger-text)', background: 'var(--danger-soft)', padding: '10px' }}
                                                >
                                                    <Trash2 size={18} aria-hidden="true" />
                                                </button>
                                            </div>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ol>
                )}
            </div>
        </div>
    );
};

export default LeadStageSettings;
