import api from './client';

const unwrap = (res) => res.data;

export const incentivesApi = {
  courses: () => api.get('courses/').then(unwrap),
  saveCourse: (course) => (course.id ? api.patch(`courses/${course.id}/`, course) : api.post('courses/', course)).then(unwrap),
  rules: () => api.get('split-rules/', { params: { active: 'true' } }).then(unwrap),
  saveRule: (body) => api.post('split-rules/', body).then(unwrap),
  my: () => api.get('incentives/my/').then(unwrap),
  master: () => api.get('incentives/master/').then(unwrap),
  pending: () => api.get('incentives/pending/').then(unwrap),
  needsAllocation: () => api.get('incentives/needs-allocation/').then(unwrap),
  allocate: (body) => api.post('incentives/allocate/', body).then(unwrap),
  settle: (body) => api.post('incentives/settle/', body).then(unwrap),
  ledger: () => api.get('incentives/ledger/').then(unwrap),
  // The statement is an HTML page behind login: fetch it with the token and open it
  openStatement: async (id) => {
    const res = await api.get(`incentives/${id}/statement/`, { responseType: 'text', transformResponse: (d) => d });
    const url = URL.createObjectURL(new Blob([res.data], { type: 'text/html' }));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  },
};

export const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
