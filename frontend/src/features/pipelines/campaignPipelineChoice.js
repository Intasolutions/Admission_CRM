// What the person chose in the campaign form's "Pipeline and stages" part, as plain data.
//   mode 'existing': use a pipeline that already exists (`pipelineId`; '' = the standard one)
//   mode 'new':      build one from the stages of `sourceId` (tick, reorder, rename) plus Stage library rows (`libraryId`)
// Lost / Next intake / Domestic always come along, so they are never offered.
import { EXIT_KINDS } from '../../constants/stageKinds';

export const emptyChoice = () => ({
  mode: 'existing', pipelineId: '', sourceId: '', stagesFor: '', stages: [], stagesError: '', newName: '', nameTouched: false,
});

const byOrderThenId = (a, b) => ((a.order || 0) - (b.order || 0)) || (a.id - b.id);

/** The stages of a pipeline as rows of the tick list: all ticked, with their own names. */
export const rowsFromStages = (stages) => [...stages].sort(byOrderThenId).map((s) => ({
  id: s.id, name: s.name, original: s.name, kind: s.kind || 'open', keep: true, libraryStageId: s.library_stage || null,
}));

/** A row for a stage taken from the Stage library (can be renamed or removed). */
export const rowFromLibrary = (entry) => ({
  id: `lib-${entry.id}`, libraryId: entry.id, name: entry.name, original: entry.name, kind: entry.kind || 'open', keep: true,
});

/** The Stage library entries the rows already carry (so the search does not offer them twice) */
export const libraryIdsOf = (rows) => rows.map((r) => r.libraryId || r.libraryStageId).filter(Boolean);

export const isExitRow = (row) => EXIT_KINDS.includes(row.kind);

/** The name a row will get: what was typed, else its old name. */
const finalName = (row) => (row.name.trim() || row.original);

/** The one sentence that says why the list cannot be saved yet ('' when it is fine). */
export const stageProblem = (rows) => {
  const kept = rows.filter((r) => isExitRow(r) || r.keep);
  if (!kept.some((r) => r.kind === 'open')) return 'Tick at least one open stage, so new leads have somewhere to start.';
  const names = kept.map((r) => finalName(r).toLowerCase());
  const repeated = names.find((n, i) => names.indexOf(n) !== i);
  if (repeated !== undefined) return 'Two stages have the same name. Give each stage its own name.';
  return '';
};

/** The body for POST pipelines/{id}/copy/: ticked and library stages in order (the server adds the exit stages). */
export const copyStagesBody = (rows) => rows
  .filter((r) => r.libraryId || (!isExitRow(r) && r.keep))
  .map((r) => (r.libraryId ? { library_id: r.libraryId, name: finalName(r) } : { id: r.id, name: finalName(r) }));

/** The name given to a new pipeline when the person has not typed one. */
export const defaultNewPipelineName = (campaignName) => `${(campaignName || '').trim() || 'New campaign'} pipeline`;

/** Move row `index` one place up (-1) or down (+1) among the rows that can be moved. Returns a new list. */
export const moveRow = (rows, id, direction) => {
  const movable = rows.filter((r) => !isExitRow(r));
  const from = movable.findIndex((r) => r.id === id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= movable.length) return rows;
  const next = [...movable];
  [next[from], next[to]] = [next[to], next[from]];
  return [...next, ...rows.filter(isExitRow)];
};
