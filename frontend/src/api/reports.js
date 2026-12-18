import api from './client';

const get = (url, params) => api.get(url, { params }).then((r) => r.data);

// Server-side numbers for the dashboards and reports (always inside the user's own visibility).
// `pipelineId` narrows the numbers to one pipeline and `campaignId` to one campaign ('' / undefined = all of them).
export const reportsApi = {
  overview: (pipelineId, campaignId) => get('dashboard/overview/', { pipeline_id: pipelineId || undefined, campaign: campaignId || undefined }),
  // `team` is the old sales / paperwork split of the steps; `pipelineId` is the real pipeline (default: the CRM's default).
  // With a campaign the funnel is that campaign's pipeline and only its leads, so no pipeline is sent.
  funnel: (team, pipelineId, campaignId) => (campaignId
    ? get('reports/funnel/', { pipeline: team, campaign: campaignId })
    : get('reports/funnel/', { pipeline: team, pipeline_id: pipelineId || undefined })),
  sources: (pipelineId, campaignId) => get('reports/sources/', { pipeline_id: pipelineId || undefined, campaign: campaignId || undefined }),
  lostReasons: (pipelineId, campaignId) => get('reports/lost-reasons/', { pipeline_id: pipelineId || undefined, campaign: campaignId || undefined }),
  payouts: () => get('reports/payouts/'),
  evidence: (days) => get('reports/evidence/', { days }),
};
