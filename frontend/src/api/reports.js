import api from './client';

const get = (url, params) => api.get(url, { params }).then((r) => r.data);

// Server-side numbers for the dashboards and reports (always inside the user's own visibility)
export const reportsApi = {
  // `pipelineId` narrows the numbers to one pipeline ('' / undefined = all of them)
  overview: (pipelineId) => get('dashboard/overview/', { pipeline_id: pipelineId || undefined }),
  // `team` is the old sales / paperwork split of the steps; `pipelineId` is the real pipeline (default: the CRM's default)
  funnel: (team, pipelineId) => get('reports/funnel/', { pipeline: team, pipeline_id: pipelineId || undefined }),
  sources: (pipelineId) => get('reports/sources/', { pipeline_id: pipelineId || undefined }),
  lostReasons: (pipelineId) => get('reports/lost-reasons/', { pipeline_id: pipelineId || undefined }),
  payouts: () => get('reports/payouts/'),
  evidence: (days) => get('reports/evidence/', { days }),
};
