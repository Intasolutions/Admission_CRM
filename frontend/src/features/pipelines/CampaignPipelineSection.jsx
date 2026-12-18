import React, { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { pipelinesApi, serverMessage } from '../../api/pipelines';
import { EXIT_KINDS, KIND_LABELS } from '../../constants/stageKinds';
import StageSearch from '../stageLibrary/StageSearch';
import PipelineSelect from './PipelineSelect';
import {
  defaultNewPipelineName, isExitRow, libraryIdsOf, moveRow, rowFromLibrary, rowsFromStages, stageProblem,
} from './campaignPipelineChoice';

const labelStyle = { display: 'block', marginBottom: '8px', fontSize: '13px', fontWeight: '600' };
const hintStyle = { fontSize: '12px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.4 };
const smallButton = {
  minWidth: 32, minHeight: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8,
  background: 'var(--bg-tertiary)', border: '1px solid var(--border-color)', cursor: 'pointer', color: 'var(--text-primary)',
};

/**
 * "Pipeline and stages for this campaign" (inside the campaign form).
 *  - `choice` / `onChange(patch)`: see campaignPipelineChoice.js (the parent keeps the state and does the saving).
 *  - `canMakeNew`: the person may build a new pipeline (settings.stages, Admin).
 *  - `fixed`: for a campaign that already has leads. Its pipeline is shown as plain text; `fixed.onChangePipeline`
 *    (only given to people who may) opens the "Change pipeline" preview dialog.
 */
const CampaignPipelineSection = ({ choice, onChange, pipelines, defaultPipeline, canMakeNew, campaignName, fixed = null, disabled = false }) => {
  const active = pipelines.filter((p) => p.is_active);
  const standardId = defaultPipeline ? String(defaultPipeline.id) : '';
  const existingId = choice.pipelineId || standardId;
  const sourceId = choice.sourceId || standardId;
  const makingNew = canMakeNew && choice.mode === 'new';

  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  // The stages added from the Stage library stay when the person starts from another pipeline
  const choiceRef = useRef(choice);
  useEffect(() => { choiceRef.current = choice; }, [choice]);

  // The stages of the pipeline the new one starts from
  useEffect(() => {
    if (!makingNew || !sourceId || choice.stagesFor === sourceId) return undefined;
    let alive = true;
    pipelinesApi.stages(sourceId)
      .then((list) => {
        if (!alive) return;
        const fromLibrary = (choiceRef.current.stages || []).filter((r) => r.libraryId);
        const own = rowsFromStages(list);
        const open = own.filter((r) => !isExitRow(r));
        onChangeRef.current({ sourceId, stagesFor: sourceId, stages: [...open, ...fromLibrary, ...own.filter(isExitRow)], stagesError: '' });
      })
      .catch((err) => { if (alive) onChangeRef.current({ sourceId, stagesFor: sourceId, stages: [], stagesError: serverMessage(err, 'The stages could not be loaded.') }); });
    return () => { alive = false; };
  }, [makingNew, sourceId, choice.stagesFor]);

  if (fixed) {
    return (
      <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: 16, margin: 0, minWidth: 0 }}>
        <legend style={{ ...labelStyle, padding: '0 6px', marginBottom: 0 }}>Pipeline and stages for this campaign</legend>
        <p style={{ margin: 0, fontSize: 14 }}>
          Pipeline: <strong>{fixed.name}</strong>
        </p>
        <p style={hintStyle}>
          This campaign already has {fixed.leadCount} {fixed.leadCount === 1 ? 'lead' : 'leads'}, so its pipeline cannot be swapped in this form.
          {fixed.onChangePipeline
            ? ' Use "Change pipeline" to move the campaign and its leads together.'
            : ' Ask an Admin if it needs to use another pipeline.'}
        </p>
        {fixed.onChangePipeline && (
          <button type="button" className="btn-secondary" style={{ marginTop: 10, minHeight: 40 }} onClick={fixed.onChangePipeline} disabled={disabled}>
            Change pipeline
          </button>
        )}
      </fieldset>
    );
  }

  const rows = choice.stages;
  const openRows = rows.filter((r) => r.libraryId || !isExitRow(r));
  const exitRows = rows.filter((r) => !r.libraryId && isExitRow(r));
  const problem = makingNew && choice.stagesFor === sourceId ? stageProblem(rows) : '';
  const hasWon = rows.some((r) => r.kind === 'won' && (r.keep || isExitRow(r)));
  const newName = choice.nameTouched ? choice.newName : defaultNewPipelineName(campaignName);

  const setRow = (id, patch) => onChange({ stages: rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  const addFromLibrary = (entry) => onChange({ stages: [...rows.filter((r) => !isExitRow(r)), rowFromLibrary(entry), ...rows.filter(isExitRow)] });
  const removeRow = (id) => onChange({ stages: rows.filter((r) => r.id !== id) });

  return (
    <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 12, padding: 16, margin: 0, minWidth: 0 }}>
      <legend style={{ ...labelStyle, padding: '0 6px', marginBottom: 0 }}>Pipeline and stages for this campaign</legend>
      <p style={{ ...hintStyle, marginTop: 0, marginBottom: 12 }}>
        A campaign is connected to one pipeline and the pipeline holds the stages. Every lead of this campaign follows these stages.
      </p>

      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
        <input
          type="radio" name="camp-pipeline-mode" checked={!makingNew} disabled={disabled}
          onChange={() => onChange({ mode: 'existing' })}
          style={{ width: 18, height: 18, accentColor: 'var(--brand-blue)' }}
        />
        Use an existing pipeline
      </label>
      {!makingNew && (
        <div style={{ margin: '10px 0 0 26px' }}>
          <label htmlFor="camp-pipeline" className="ui-label">Pipeline</label>
          <PipelineSelect
            id="camp-pipeline"
            value={existingId}
            onChange={(value) => onChange({ pipelineId: value })}
            pipelines={active}
            showUsage
            disabled={disabled}
          />
        </div>
      )}

      {canMakeNew && (
        <>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', marginTop: 14 }}>
            <input
              type="radio" name="camp-pipeline-mode" checked={makingNew} disabled={disabled}
              onChange={() => onChange({ mode: 'new' })}
              style={{ width: 18, height: 18, accentColor: 'var(--brand-blue)' }}
            />
            Make a new pipeline from the old stages
          </label>
          {makingNew && (
            <div style={{ margin: '10px 0 0 26px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label htmlFor="camp-pipeline-source" className="ui-label">Start from</label>
                <PipelineSelect
                  id="camp-pipeline-source"
                  value={sourceId}
                  onChange={(value) => onChange({ sourceId: value })}
                  pipelines={active}
                  disabled={disabled}
                />
                <p style={hintStyle}>
                  Tick the stages this campaign needs, put them in order and rename them if you like. Stages that handle Lost, Next Intake
                  and Domestic leads are always included.
                </p>
              </div>

              {choice.stagesFor !== sourceId && !choice.stagesError && <p role="status" style={hintStyle}>Loading the stages…</p>}
              {choice.stagesError && <p role="alert" className="ui-field-error">{choice.stagesError}</p>}

              {choice.stagesFor === sourceId && rows.length > 0 && (
                <ul aria-label="Stages of the new pipeline" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {openRows.map((row, index) => (
                    <li key={row.id} style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: row.keep ? 1 : 0.55 }}>
                      {row.libraryId ? (
                        <button type="button" style={smallButton} aria-label={`Remove ${row.original}`} disabled={disabled} onClick={() => removeRow(row.id)}>
                          <X size={14} aria-hidden="true" />
                        </button>
                      ) : (
                        <input
                          type="checkbox" checked={row.keep} disabled={disabled}
                          aria-label={`Include ${row.original}`}
                          onChange={(e) => setRow(row.id, { keep: e.target.checked })}
                          style={{ width: 18, height: 18, accentColor: 'var(--brand-blue)', flexShrink: 0 }}
                        />
                      )}
                      <input
                        className="glass-input" style={{ flex: 1, minWidth: 0 }} value={row.name} disabled={disabled || !row.keep}
                        aria-label={`Name of ${row.original}`} maxLength={100}
                        onChange={(e) => setRow(row.id, { name: e.target.value })}
                      />
                      {row.libraryId && <span style={{ fontSize: 11, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>from the library</span>}
                      {row.kind !== 'open' && (
                        <span style={{ fontSize: 11, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{KIND_LABELS[row.kind] || row.kind}</span>
                      )}
                      <button type="button" style={smallButton} aria-label={`Move ${row.original} up`} disabled={disabled || index === 0} onClick={() => onChange({ stages: moveRow(rows, row.id, -1) })}>
                        <ArrowUp size={14} aria-hidden="true" />
                      </button>
                      <button type="button" style={smallButton} aria-label={`Move ${row.original} down`} disabled={disabled || index === openRows.length - 1} onClick={() => onChange({ stages: moveRow(rows, row.id, 1) })}>
                        <ArrowDown size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                  {exitRows.map((row) => (
                    <li key={row.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input type="checkbox" checked disabled aria-label={`${row.original} is always included`} style={{ width: 18, height: 18, flexShrink: 0 }} />
                      <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}>{row.original}</span>
                      <span style={{ fontSize: 11, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{KIND_LABELS[row.kind] || row.kind} - always included</span>
                    </li>
                  ))}
                </ul>
              )}
              {problem && <p role="alert" className="ui-field-error" style={{ margin: 0 }}>{problem}</p>}
              {!problem && choice.stagesFor === sourceId && rows.length > 0 && !hasWon && (
                <p role="note" style={{ ...hintStyle, color: 'var(--warning-text)', margin: 0 }}>
                  No converted (&quot;won&quot;) stage is ticked, so no commission will be calculated for leads of this pipeline.
                </p>
              )}

              {choice.stagesFor === sourceId && (
                <StageSearch
                  label="Add a stage from the Stage library"
                  placeholder="Search for a stage the pipeline above does not have"
                  excludeIds={libraryIdsOf(rows)}
                  hideKinds={EXIT_KINDS}
                  busy={disabled}
                  onPick={addFromLibrary}
                />
              )}

              <div>
                <label htmlFor="camp-pipeline-newname" className="ui-label">Name of the new pipeline</label>
                <input
                  id="camp-pipeline-newname" className="glass-input" maxLength={100} disabled={disabled}
                  value={newName}
                  onChange={(e) => onChange({ newName: e.target.value, nameTouched: true })}
                />
              </div>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
};

export default CampaignPipelineSection;
