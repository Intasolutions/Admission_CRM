import axios from 'axios';
import { API_BASE_URL } from './client';

// The public website never sends a login token and never redirects to the login page.
const pub = axios.create({ baseURL: API_BASE_URL, timeout: 20000 });

export const publicApi = {
  colleges: (params) => pub.get('public/colleges/', { params }).then((r) => r.data),
  college: (slug) => pub.get(`public/colleges/${slug}/`).then((r) => r.data),
  courses: (params) => pub.get('public/courses/', { params }).then((r) => r.data),
  course: (slug) => pub.get(`public/courses/${slug}/`).then((r) => r.data),
  compare: (slugs) => pub.get('public/compare/', { params: { slugs: slugs.join(',') } }).then((r) => r.data),
  cities: () => pub.get('public/cities/').then((r) => r.data),
  universities: () => pub.get('public/universities/').then((r) => r.data),
  inquire: (body) => pub.post('public/inquiries/', body).then((r) => r.data),
  // brochures and college photos come from the API's own address
  fileUrl: (url) => `${API_BASE_URL.replace(/api\/$/, '')}${url.replace(/^\//, '')}`,
};

export const rupees = (v) => (v == null ? 'On request' : `₹${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
