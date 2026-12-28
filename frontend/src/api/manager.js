import api from './client';
import { asList } from './lists';

const data = (r) => r.data;

export const callListsApi = {
  list: () => api.get('call-lists/').then(data),
  get: (id) => api.get(`call-lists/${id}/`).then(data),
  create: (body) => api.post('call-lists/', body).then(data),
  remove: (id) => api.delete(`call-lists/${id}/`),
};

export const teamReportApi = {
  team: (month) => api.get('team-report/', { params: { month: month || undefined } }).then(data),
  person: (id, month) => api.get(`team-report/${id}/`, { params: { month: month || undefined } }).then(data),
};

export const targetsApi = {
  list: () => api.get('sales-targets/').then((r) => asList(r.data)),
  save: (existing, body) => (existing ? api.patch(`sales-targets/${existing.id}/`, body) : api.post('sales-targets/', body)).then(data),
  remove: (id) => api.delete(`sales-targets/${id}/`),
};

export const talkTime = (seconds) => {
  const s = seconds || 0;
  if (s < 60) return `${s} s`;
  const mins = Math.round(s / 60);
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`;
};
