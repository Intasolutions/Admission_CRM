import React, { useState, useEffect, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Plus, Trash2, Save, X, Edit2, ArrowUp, ArrowDown } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { pipelinesApi } from '../api/pipelines';
import { addStageToPipeline, unlinkStageFromLibrary } from '../api/stageLibrary';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';
import { KindBadge, StageKindField, StageReasonField, StageTeamField } from '../features/stageLibrary/StageParts';
import StageSearch from '../features/stageLibrary/StageSearch';
import { DEFAULT_STAGE, STUDENT_STEP_NAMES, TEAMS, labelStyle, normaliseProbability, usedInLabel } from '../features/stageLibrary/stageOptions';

const errorMessage = (err, fallback) => {
    const data = err?.response?.data;
    if (!data) return fallback;
    if (typeof data === 'string') return fallback;
    const first = data.detail || Object.values(data).flat()[0];
    return first ? `${fallback}: ${first}` : fallback;
};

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
    const [keepInLibrary, setKeepInLibrary] = useState(true);   // a brand-new stage is also kept in the Stage library
    const [searchKey, setSearchKey] = useState(0);              // reloads the library search after something was added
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

    // A stage taken from the Stage library: this pipeline gets its own copy, linked to the library stage
    const pickFromLibrary = async (entry) => {
        if (saving) return;
        setSaving(true);
        try {
            const stage = await addStageToPipeline(pipelineId, { library_stage_id: entry.id });
            toast.success(`Stage "${stage.name}" added from the library`);
            setSearchKey((n) => n + 1);
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not add stage'));
        } finally {
            setSaving(false);
        }
    };

    // A brand-new stage: made here, and (unless the tick is removed) kept in the library for the next pipeline
    const handleAddStage = async (e) => {
        e.preventDefault();
        if (saving) return;
        setSaving(true);
        try {
            await addStageToPipeline(pipelineId, {
                new_stage: { ...newStage, probability: normaliseProbability(newStage.probability) },
                save_to_library: keepInLibrary,
            });
            toast.success(`Stage "${newStage.name}" added`);
            setNewStage(DEFAULT_STAGE);
            setIsAdding(false);
            setSearchKey((n) => n + 1);
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not add stage'));
        } finally {
            setSaving(false);
        }
    };

    const unlink = async (stage) => {
        const ok = await confirmDialog({
            title: `Stop following the library?`,
            message: `"${stage.name}" keeps everything it has, but it will no longer be listed as used in this pipeline in the Stage library, and "Update pipelines" will not change it.`,
            confirmText: 'Stop following',
        });
        if (!ok) return;
        try {
            await unlinkStageFromLibrary(stage.id);
            toast.success('This stage now stands on its own');
            setEditingStage(null);
            refresh();
        } catch (err) {
            console.error(err);
            toast.error(errorMessage(err, 'Could not unlink the stage'));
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
            student_step: stage.student_step || '',
            reason_required: stage.reason_required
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
                        <StageSearch
                            label="Search the Stage library"
                            pipelineId={pipelineId}
                            refreshKey={searchKey}
                            busy={saving}
                            onPick={pickFromLibrary}
                            onCreate={(name) => { setNewStage((current) => ({ ...current, name })); document.getElementById('new-stage-name')?.focus(); }}
                        />
                        <p style={{ margin: '18px 0 12px', fontSize: '13px', fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Or make a brand-new stage
                        </p>
                        <form onSubmit={handleAddStage} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                            <div>
                                <label htmlFor="new-stage-name" style={labelStyle}>Stage name</label>
                                <input
                                    id="new-stage-name"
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
                            <StageReasonField id="new-stage-reason" form={newStage} onChange={reason_required => setNewStage({ ...newStage, reason_required })} />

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

                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <input
                                    type="checkbox"
                                    id="new-stage-library"
                                    checked={keepInLibrary}
                                    onChange={e => setKeepInLibrary(e.target.checked)}
                                    style={{ width: '18px', height: '18px' }}
                                />
                                <label htmlFor="new-stage-library" style={{ fontSize: '14px' }}>Also keep it in the Stage library, so other pipelines can use it</label>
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
                                            <StageReasonField id={`edit-reason-${stage.id}`} form={editFormData} onChange={reason_required => setEditFormData({ ...editFormData, reason_required })} />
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

                                            {stage.library_stage && (
                                                <p style={{ fontSize: '13px', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5 }}>
                                                    From the Stage library: <strong>{stage.library_stage_name}</strong> ({usedInLabel(stage.library_used_in)}).{' '}
                                                    <button type="button" className="btn-text" onClick={() => unlink(stage)} disabled={saving}>Stop following the library</button>
                                                </p>
                                            )}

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
                                                <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', marginTop: '2px' }}>
                                                    Step {index + 1}
                                                    {stage.library_stage && <> &middot; From the Stage library ({usedInLabel(stage.library_used_in)})</>}
                                                </div>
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
