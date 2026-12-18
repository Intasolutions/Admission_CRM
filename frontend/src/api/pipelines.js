// Pipelines, the field library and the fields each pipeline uses.
//
// Words: in the API the OLD stage field `pipeline` (sales / paperwork / none) is the TEAM that works a stage.
// A real pipeline is always `pipeline_id` / `pipeline_name`. Screens say "Team" for the first and "Pipeline" for the second.
import api from './client';
import { asList } from './lists';
import { EXIT_KINDS } from '../constants/stageKinds';

const unwrap = (res) => res.data;

export const pipelinesApi = {
  list: () => api.get('pipelines/').then((r) => asList(r.data)),
  create: (body) => api.post('pipelines/', body).then(unwrap),
  update: (id, body) => api.patch(`pipelines/${id}/`, body).then(unwrap),
  remove: (id) => api.delete(`pipelines/${id}/`),
  // `stages` (optional) = [{ id, name? }] in the wanted order: only those stages of the source are copied
  // (Lost / Next intake / Domestic always come along at the end)
  copy: (id, name, stages) => api.post(`pipelines/${id}/copy/`, stages ? { name, stages } : { name }).then(unwrap),
  health: (id) => api.get(`pipelines/${id}/health/`).then((r) => asList(r.data)),
  // The fields a lead of this pipeline carries, in form order
  fields: (id) => api.get(`pipelines/${id}/fields/`).then((r) => asList(r.data)),
  stages: (id) => api.get('stages/', { params: id ? { pipeline_id: id } : undefined }).then((r) => asList(r.data)),
};

// Campaigns: each one is connected to a pipeline, and the pipeline has the stages
export const campaignsApi = {
  list: () => api.get('campaigns/').then((r) => asList(r.data)),
  // What WOULD happen if the campaign used another pipeline (nothing changes)
  previewPipelineChange: (id, pipelineId) => api.post(`campaigns/${id}/change_pipeline/`, { pipeline_id: Number(pipelineId), dry_run: true }).then(unwrap),
  // Connect the campaign to another pipeline and move its leads along (Admin, reason needed when leads move)
  changePipeline: (id, pipelineId, reason) => api.post(`campaigns/${id}/change_pipeline/`, { pipeline_id: Number(pipelineId), reason }).then(unwrap),
};

// Admin: move one lead to another campaign (and so into that campaign's pipeline)
export const moveLeadToCampaign = (leadId, body) => api.post(`leads/${leadId}/move_campaign/`, body).then(unwrap);

// The shared library of fields (Settings > Custom Fields)
export const customFieldsApi = {
  list: () => api.get('custom-fields/').then((r) => asList(r.data)),
  create: (body) => api.post('custom-fields/', body).then(unwrap),
  update: (id, body) => api.patch(`custom-fields/${id}/`, body).then(unwrap),
  remove: (id) => api.delete(`custom-fields/${id}/`),
};

// A library field attached to one pipeline (its place in the form, required, required from a stage ...)
export const pipelineFieldsApi = {
  list: (pipelineId) => api.get('pipeline-fields/', { params: pipelineId ? { pipeline_id: pipelineId } : undefined }).then((r) => asList(r.data)),
  attach: (body) => api.post('pipeline-fields/', body).then(unwrap),
  update: (id, body) => api.patch(`pipeline-fields/${id}/`, body).then(unwrap),
  remove: (id) => api.delete(`pipeline-fields/${id}/`),
  reorder: (pipelineId, ids) => api.post('pipeline-fields/reorder/', { pipeline_id: pipelineId, ids }).then(unwrap),
};

// ---- small helpers used by several screens ----

export const activePipelines = (list) => list.filter((p) => p.is_active);

/** The CRM's default pipeline (or, failing that, the first active one). */
export const defaultPipelineOf = (list) => list.find((p) => p.is_default) || list.find((p) => p.is_active) || list[0] || null;

/** "Admissions (used by 3 campaigns)" - for the lists a campaign is connected from */
export const pipelineUsageLabel = (pipeline) => {
  if (!pipeline) return '';
  const n = pipeline.campaign_count ?? 0;
  const used = n === 0 ? 'not used by a campaign yet' : `used by ${n} ${n === 1 ? 'campaign' : 'campaigns'}`;
  return `${pipelineLabel(pipeline)} (${used})`;
};

/** "Study abroad" or "Study abroad (archived)" */
export const pipelineLabel = (pipeline) => (pipeline ? `${pipeline.name}${pipeline.is_active ? '' : ' (archived)'}` : '');

/** True when the stages come from more than one pipeline (so their names may repeat). */
export const hasSeveralPipelines = (stages) => new Set(stages.map((s) => s.pipeline_id)).size > 1;

/** "Documents", or "Documents (Study abroad)" when several pipelines are in play and two stages could share a name. */
export const stageLabel = (stage, several) => (several && stage.pipeline_name ? `${stage.name} (${stage.pipeline_name})` : stage.name);

const byOrderThenId = (a, b) => (a.order - b.order) || (a.id - b.id);

/**
 * The stage a lead may move to in the normal way: the next stage of the SAME pipeline by (order, id), skipping
 * Lost / Next intake / Domestic (those can always be chosen on their own). Mirror of `next_open_stage` in
 * backend/leads/pipelines.py; the server decides, this only greys out what it would refuse.
 */
export const nextOpenStage = (stage, stages) => {
  if (!stage) return null;
  return stages
    .filter((s) => String(s.pipeline_id) === String(stage.pipeline_id) && !EXIT_KINDS.includes(s.kind))
    .filter((s) => byOrderThenId(s, stage) > 0)
    .sort(byOrderThenId)[0] || null;
};

/**
 * Field errors the server sends for custom fields: `{ custom_data: { "<fieldId>": "message" } }`.
 * Returns `{ "<fieldId>": "message", ... }` ({} when the error is about something else).
 */
export const customFieldErrors = (err) => {
  const raw = err?.response?.data?.custom_data;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).map(([id, msg]) => [id, Array.isArray(msg) ? msg.join(' ') : String(msg)]));
};

/** Plain words for a field type */
export const FIELD_TYPE_LABELS = {
  text: 'Short text',
  textarea: 'Long text',
  number: 'Number',
  currency: 'Amount of money',
  date: 'Date',
  dropdown: 'Dropdown (pick one)',
  checkbox: 'Yes / No tick box',
  email: 'E-mail address',
  phone: 'Phone number',
};

/**
 * The server's own sentence for an error, without the technical field name in front of it
 * ("A pipeline with this name already exists."), also when it is nested ({ new_field: { options: [...] } }).
 */
export const serverMessage = (err, fallback = 'Something went wrong') => {
  if (!err?.response) return 'Network error: could not reach the server.';
  const find = (value) => {
    if (typeof value === 'string') return value.length > 300 ? null : value;
    if (Array.isArray(value)) return value.length ? find(value[0]) : null;
    if (value && typeof value === 'object') {
      for (const inner of Object.values(value)) {
        const found = find(inner);
        if (found) return found;
      }
    }
    return null;
  };
  return find(err.response.data) || fallback;
};
