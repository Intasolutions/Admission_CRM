import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, ChevronRight, Edit2, Plus, RefreshCw, Save, Search, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { serverMessage } from '../api/pipelines';
import { stageLibraryApi } from '../api/stageLibrary';
import { confirmDialog } from '../components/ui/confirm';
import UpdatePipelinesDialog from '../features/stageLibrary/UpdatePipelinesDialog';
import usePipelines from '../features/pipelines/usePipelines';
import PipelineSelect from '../features/pipelines/PipelineSelect';
import { KindBadge, StageKindField, StageReasonField, StageTeamField } from '../features/stageLibrary/StageParts';
import {
  DEFAULT_STAGE, FIELD_LABELS, STAGE_KINDS, STUDENT_STEP_NAMES, TEAMS, labelStyle, normaliseProbability, teamInfo, usedInLabel,
} from '../features/stageLibrary/stageOptions';
import useStageSearch from '../features/stageLibrary/useStageSearch';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const emptyForm = () => ({ ...DEFAULT_STAGE, partner_label: '', student_label: '', student_step: '', addToPipeline: false, pipelineId: '' });
const formFrom = (entry) => ({
  name: entry.name, color: entry.color, is_final: entry.is_final, probability: entry.probability, kind: entry.kind, pipeline: entry.team, reason_required: entry.reason_required,
  partner_label: entry.partner_label || '', student_label: entry.student_label || '', student_step: entry.student_step || '',
});

/** The fields of a library stage (adding one and editing one use the same form). */
const StageFields = ({ idPrefix, form, setForm }) => (
  <>
    <div>
      <label htmlFor={`${idPrefix}-name`} style={labelStyle}>Stage name</label>
      <input id={`${idPrefix}-name`} className="glass-input" placeholder="e.g. Counselling Done" required autoFocus maxLength={100}
        value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(160px, 100%), 1fr))', gap: 16 }}>
      <div>
        <label htmlFor={`${idPrefix}-probability`} style={labelStyle}>Suggested probability (%)</label>
        <input id={`${idPrefix}-probability`} type="number" inputMode="numeric" min="0" max="100" className="glass-input"
          value={form.probability} onChange={(e) => setForm({ ...form, probability: e.target.value })} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-color`} style={labelStyle}>Colour</label>
        <input id={`${idPrefix}-color`} type="color" value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })}
          style={{ width: '100%', height: 44, border: '1px solid var(--border-strong)', borderRadius: 'var(--radius-sm)', background: 'none', cursor: 'pointer' }} />
      </div>
    </div>
    <StageKindField id={`${idPrefix}-kind`} value={form.kind} onChange={(kind) => setForm({ ...form, kind })} />
    <StageTeamField id={`${idPrefix}-team`} value={form.pipeline} onChange={(pipeline) => setForm({ ...form, pipeline })} />
    <StageReasonField id={`${idPrefix}-reason`} form={form} onChange={(reason_required) => setForm({ ...form, reason_required })} />
    <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
      <div>
        <label htmlFor={`${idPrefix}-plabel`} className="ui-label">Words partners see</label>
        <input id={`${idPrefix}-plabel`} className="glass-input" maxLength={60} placeholder="blank = automatic" value={form.partner_label}
          onChange={(e) => setForm({ ...form, partner_label: e.target.value })} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-slabel`} className="ui-label">Words students see</label>
        <input id={`${idPrefix}-slabel`} className="glass-input" maxLength={60} placeholder="blank = automatic" value={form.student_label}
          onChange={(e) => setForm({ ...form, student_label: e.target.value })} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-sstep`} className="ui-label">Student tracker step</label>
        <select id={`${idPrefix}-sstep`} className="glass-input" value={form.student_step} onChange={(e) => setForm({ ...form, student_step: e.target.value })}>
          <option value="">Automatic</option>
          {STUDENT_STEP_NAMES.map((name, i) => <option key={name} value={i + 1}>{i + 1}. {name}</option>)}
        </select>
      </div>
    </div>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <input type="checkbox" id={`${idPrefix}-final`} checked={form.is_final} onChange={(e) => setForm({ ...form, is_final: e.target.checked })} style={{ width: 18, height: 18 }} />
      <label htmlFor={`${idPrefix}-final`} style={{ fontSize: 14 }}>Mark as Final Stage</label>
    </div>
  </>
);

/** What the form sends */
const bodyFrom = (form) => ({
  name: form.name.trim(), color: form.color, is_final: form.is_final, probability: normaliseProbability(form.probability), kind: form.kind,
  team: form.pipeline, partner_label: form.partner_label, student_label: form.student_label,
  student_step: form.student_step ? Number(form.student_step) : null, reason_required: form.reason_required,
});

/** One line per pipeline that has a copy of this stage */
const Copies = ({ entry }) => (
  <ul aria-label={`Pipelines that use ${entry.name}`} style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
    {entry.copies.length === 0 && <li style={{ fontSize: 13, color: 'var(--text-secondary)' }}>No pipeline has this stage yet. Add it from a pipeline&apos;s Stages tab.</li>}
    {entry.copies.map((c) => (
      <li key={c.stage_id} style={{ fontSize: 13, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' }}>
        <Link to={`/settings/pipelines/${c.pipeline_id}?tab=stages`} style={{ fontWeight: 700 }}>{c.pipeline_name}{c.pipeline_is_active ? '' : ' (archived)'}</Link>
        <span style={{ color: 'var(--text-secondary)' }}>
          {c.stage_name !== entry.name ? `as “${c.stage_name}”` : 'same name'} · {plural(c.lead_count, 'lead', 'leads')}
        </span>
        {c.differs.length > 0 && (
          <span style={{ color: 'var(--warning-text)' }}>differs: {c.differs.map((f) => FIELD_LABELS[f].toLowerCase()).join(', ')}</span>
        )}
      </li>
    ))}
  </ul>
);

/** Settings > Stage library: the shelf of stages that pipelines take a copy of. */
const StageLibrary = () => {
  const { active } = usePipelines();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [team, setTeam] = useState('');
  const [unused, setUnused] = useState(false);
  const [archived, setArchived] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const filters = {
    ...(kind ? { kind } : {}), ...(team ? { team } : {}), ...(unused ? { unused: 'true' } : {}), ...(archived ? { include_archived: 'true' } : {}),
  };
  const { rows, loading, error } = useStageSearch(query, filters, refreshKey);
  const reload = () => setRefreshKey((n) => n + 1);

  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(emptyForm());
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState(DEFAULT_STAGE);
  const [openId, setOpenId] = useState(null);
  const [updating, setUpdating] = useState(null);
  const [saving, setSaving] = useState(false);

  const create = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const body = bodyFrom(form);
      if (form.addToPipeline && form.pipelineId) body.pipeline_id = Number(form.pipelineId);
      await stageLibraryApi.create(body);
      toast.success(`“${body.name}” added to the Stage library`);
      setAdding(false);
      setForm(emptyForm());
      reload();
    } catch (err) {
      toast.error(serverMessage(err, 'The stage could not be added.'));
    } finally {
      setSaving(false);
    }
  };

  const save = async (e, entry) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await stageLibraryApi.update(entry.id, bodyFrom(editForm));
      toast.success('Library stage updated. The pipelines have not changed.');
      setEditingId(null);
      reload();
    } catch (err) {
      toast.error(serverMessage(err, 'The stage could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const setArchivedState = async (entry, value) => {
    try {
      await stageLibraryApi.update(entry.id, { is_archived: value });
      toast.success(value ? `“${entry.name}” archived` : `“${entry.name}” is back in the library`);
      reload();
    } catch (err) {
      toast.error(serverMessage(err, 'The stage could not be changed.'));
    }
  };

  const remove = async (entry) => {
    const ok = await confirmDialog({
      title: `Delete “${entry.name}” from the library?`, message: 'No pipeline uses it. This cannot be undone.', confirmText: 'Delete', danger: true,
    });
    if (!ok) return;
    try {
      await stageLibraryApi.remove(entry.id);
      toast.success('Deleted from the Stage library');
      reload();
    } catch (err) {
      toast.error(serverMessage(err, 'The stage could not be deleted.'));
    }
  };

  const filtered = Boolean(query.trim() || kind || team || unused);

  return (
    <div className="page-container">
      <div className="page-header-responsive" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/settings" className="icon-btn" aria-label="Back to settings"><ArrowLeft size={20} aria-hidden="true" /></Link>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '28px', marginBottom: '4px' }}>Stage library</h1>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              Every stage you have, in one searchable place. A pipeline keeps its own copy of a stage (its own order and forecast %); the copy remembers
              where it came from, so you can see where a stage is used and update the pipelines together.
            </p>
          </div>
        </div>
        {!adding && (
          <button type="button" className="btn-primary" style={{ display: 'flex', alignItems: 'center', gap: 8 }} onClick={() => setAdding(true)}>
            <Plus size={18} aria-hidden="true" /> Add stage
          </button>
        )}
      </div>

      {adding && (
        <section className="glass-card" aria-label="Add a stage to the library" style={{ border: '1px solid var(--accent-primary)', marginBottom: 16 }}>
          <form onSubmit={create} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <StageFields idPrefix="lib-new" form={form} setForm={setForm} />
            <div style={{ background: 'var(--accent-soft)', padding: 12, borderRadius: 8 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                <input type="checkbox" checked={form.addToPipeline} onChange={(e) => setForm({ ...form, addToPipeline: e.target.checked, pipelineId: form.pipelineId || String(active[0]?.id || '') })} style={{ width: 18, height: 18 }} />
                Also add it to a pipeline now
              </label>
              {form.addToPipeline && (
                <div style={{ marginTop: 10 }}>
                  <label htmlFor="lib-new-pipeline" className="ui-label">Pipeline</label>
                  <PipelineSelect id="lib-new-pipeline" value={form.pipelineId} onChange={(value) => setForm({ ...form, pipelineId: value })} pipelines={active} />
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 12 }}>
              <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={saving}><Save size={18} aria-hidden="true" /> {saving ? 'Saving…' : 'Save to library'}</button>
              <button type="button" className="btn-secondary" onClick={() => setAdding(false)} disabled={saving}><X size={18} aria-hidden="true" /> Cancel</button>
            </div>
          </form>
        </section>
      )}

      <section aria-label="Find a stage" className="glass-card" style={{ marginBottom: 16, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', alignItems: 'end' }}>
        <div style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="library-search" style={labelStyle}>Search the library</label>
          <div style={{ position: 'relative' }}>
            <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
            <input id="library-search" type="search" className="glass-input" style={{ paddingLeft: 36 }} autoComplete="off"
              placeholder="Type a stage name or the words partners and students see" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        </div>
        <div>
          <label htmlFor="library-kind" className="ui-label">Type</label>
          <select id="library-kind" className="glass-input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">All types</option>
            {STAGE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="library-team" className="ui-label">Team</label>
          <select id="library-team" className="glass-input" value={team} onChange={(e) => setTeam(e.target.value)}>
            <option value="">All teams</option>
            {TEAMS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
          <input type="checkbox" checked={unused} onChange={(e) => setUnused(e.target.checked)} style={{ width: 18, height: 18 }} /> Not used in any pipeline
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} style={{ width: 18, height: 18 }} /> Show archived
        </label>
      </section>

      {loading && rows.length === 0 && <p role="status">Loading the Stage library…</p>}
      {error && <p role="alert" className="ui-field-error">{error}</p>}
      <p role="status" className="sr-only">{`${rows.length} ${rows.length === 1 ? 'stage' : 'stages'} found`}</p>
      {!loading && !error && rows.length === 0 && (
        <div className="glass-card" style={{ textAlign: 'center', padding: 48 }}>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
            {filtered ? 'No stage matches. Change the search or the filters.' : 'The Stage library is empty. Add the first stage.'}
          </p>
        </div>
      )}

      <ul aria-label="Stages in the library" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        {rows.map((entry) => {
          const isOpen = openId === entry.id;
          return (
            <li key={entry.id} className="glass-card" data-testid={`library-row-${entry.id}`} style={{ opacity: entry.is_archived ? 0.75 : 1 }}>
              {editingId === entry.id ? (
                <form onSubmit={(e) => save(e, entry)} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <h2 style={{ fontSize: 14, fontWeight: 700, color: 'var(--accent-primary)', margin: 0 }}>Edit library stage</h2>
                  <StageFields idPrefix={`lib-edit-${entry.id}`} form={editForm} setForm={setEditForm} />
                  <p style={{ fontSize: 13, color: 'var(--text-secondary)', margin: 0 }}>
                    Saving changes only the library. The pipelines keep their own copies until you press “Update pipelines”. A changed type or team
                    only applies to stages added from now on.
                  </p>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <button type="submit" className="btn-primary" style={{ flex: 1 }} disabled={saving}><Save size={18} aria-hidden="true" /> {saving ? 'Saving…' : 'Save library stage'}</button>
                    <button type="button" className="btn-secondary" onClick={() => setEditingId(null)} disabled={saving}><X size={18} aria-hidden="true" /> Cancel</button>
                  </div>
                </form>
              ) : (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 280px' }}>
                      <span aria-hidden="true" style={{ width: 16, height: 16, borderRadius: '50%', background: entry.color, flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(15,23,42,.15)' }} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <h2 style={{ fontSize: 16, margin: 0 }}>{entry.name}</h2>
                          <KindBadge kind={entry.kind} />
                          {entry.team !== 'none' && <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 700, textTransform: 'uppercase' }}>{teamInfo(entry.team).short}</span>}
                          {entry.is_archived && <span className="badge badge-amber" style={{ textTransform: 'none', padding: '2px 10px' }}>Archived</span>}
                        </div>
                        <button type="button" className="btn-text" aria-expanded={isOpen} aria-label={`Show where ${entry.name} is used`}
                          onClick={() => setOpenId(isOpen ? null : entry.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: 0, fontSize: 13 }}>
                          {isOpen ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                          {usedInLabel(entry.used_in_count)}
                        </button>
                        {entry.differs_count > 0 && (
                          <span style={{ fontSize: 13, color: 'var(--warning-text)', marginLeft: 10 }}>{plural(entry.differs_count, 'copy looks', 'copies look')} different</span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {entry.differs_count > 0 && !entry.is_archived && (
                        <button type="button" className="btn-primary" aria-label={`Update pipelines with ${entry.name}`} onClick={() => setUpdating(entry)}>
                          <RefreshCw size={16} aria-hidden="true" /> Update pipelines
                        </button>
                      )}
                      <button type="button" className="icon-btn" aria-label={`Edit ${entry.name}`} title="Edit" style={{ color: 'var(--accent-primary)', background: 'var(--accent-soft)', padding: 10 }}
                        onClick={() => { setEditingId(entry.id); setEditForm(formFrom(entry)); }}>
                        <Edit2 size={18} aria-hidden="true" />
                      </button>
                      {entry.is_archived ? (
                        <button type="button" className="icon-btn" aria-label={`Restore ${entry.name}`} title="Bring back" style={{ padding: 10 }} onClick={() => setArchivedState(entry, false)}>
                          <ArchiveRestore size={18} aria-hidden="true" />
                        </button>
                      ) : (
                        <button type="button" className="icon-btn" aria-label={`Archive ${entry.name}`} title="Archive (hide from search)" style={{ padding: 10 }} onClick={() => setArchivedState(entry, true)}>
                          <Archive size={18} aria-hidden="true" />
                        </button>
                      )}
                      {entry.used_in_count === 0 && (
                        <button type="button" className="icon-btn" aria-label={`Delete ${entry.name}`} title="Delete" style={{ color: 'var(--danger-text)', background: 'var(--danger-soft)', padding: 10 }} onClick={() => remove(entry)}>
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                  {isOpen && <Copies entry={entry} />}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {updating && (
        <UpdatePipelinesDialog entry={updating} onCancel={() => setUpdating(null)} onDone={() => { setUpdating(null); reload(); }} />
      )}
    </div>
  );
};

export default StageLibrary;
