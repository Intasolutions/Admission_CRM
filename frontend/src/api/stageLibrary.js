// The Stage library (Settings > Stage library): stages that pipelines take a copy of. Everything here needs `settings.stages`.
import api from './client';
import { asList } from './lists';

const unwrap = (res) => res.data;

export const stageLibraryApi = {
  // params: q (searches the name and the words partners / students see), kind, team, unused, include_archived, pipeline_id
  list: (params) => api.get('stage-library/', { params }).then((r) => asList(r.data)),
  create: (body) => api.post('stage-library/', body).then(unwrap),
  update: (id, body) => api.patch(`stage-library/${id}/`, body).then(unwrap),
  remove: (id) => api.delete(`stage-library/${id}/`),
  // What "Update pipelines" WOULD change (nothing changes)
  previewUpdate: (id) => api.post(`stage-library/${id}/update_pipelines/`, { dry_run: true }).then(unwrap),
  // copies = [{ stage_id, fields: ['color', ...] }]: the ticked copies change in one step
  applyUpdate: (id, copies) => api.post(`stage-library/${id}/update_pipelines/`, { copies }).then(unwrap),
};

// Add a stage to a pipeline: { library_stage_id, name?, probability? } or { new_stage: {...}, save_to_library? }
export const addStageToPipeline = (pipelineId, body) => api.post(`pipelines/${pipelineId}/add_stage/`, body).then(unwrap);

// "Stop following the library": the stage stands on its own from now on
export const unlinkStageFromLibrary = (stageId) => api.post(`stages/${stageId}/unlink_library/`).then(unwrap);
