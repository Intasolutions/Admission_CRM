import api from './client';

export const partnerApi = {
  leads: () => api.get('partner/leads/').then((r) => r.data),
  submit: (formData) => api.post('partner/leads/', formData).then((r) => r.data),
  addCertificates: (id, formData) => api.post(`partner/leads/${id}/certificates/`, formData).then((r) => r.data),
  earnings: () => api.get('partner/earnings/').then((r) => r.data),
};
