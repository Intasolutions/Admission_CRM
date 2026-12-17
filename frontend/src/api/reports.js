import api from './client';

const get = (url, params) => api.get(url, { params }).then((r) => r.data);

// Server-side numbers for the dashboards and reports (always inside the user's own visibility)
export const reportsApi = {
  overview: () => get('dashboard/overview/'),
  funnel: (pipeline) => get('reports/funnel/', { pipeline }),
  sources: () => get('reports/sources/'),
  lostReasons: () => get('reports/lost-reasons/'),
  payouts: () => get('reports/payouts/'),
  evidence: (days) => get('reports/evidence/', { days }),
};
