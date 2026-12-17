import api from './client';

export const studentApi = {
  me: () => api.get('student/me/').then((r) => r.data),
  // Brochure downloads need the student's sign-in, so they are fetched as a file and saved, not opened as a plain link.
  brochure: async (b) => {
    const r = await api.get(`student/brochures/${b.id}/download/`, { responseType: 'blob' });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${b.title}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
};
