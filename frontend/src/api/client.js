import axios from 'axios';

const isLocalHost = ['localhost', '127.0.0.1'].includes(window.location.hostname);

export const API_BASE_URL =
  import.meta.env.VITE_API_URL || (isLocalHost ? 'http://localhost:8000/api/' : '/api/');

const REQUEST_TIMEOUT_MS = 20000;
const REFRESH_PATH = 'token/refresh/';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
});

export const clearTokens = () => {
  localStorage.removeItem('access_token');
  localStorage.removeItem('refresh_token');
};

// Sends the user to the login page, remembering where they were so Login can
// bring them back after signing in.
const redirectToLogin = () => {
  clearTokens();
  const { pathname, search } = window.location;
  if (pathname.startsWith('/login')) return;
  const next = encodeURIComponent(`${pathname}${search}`);
  window.location.assign(`/login?next=${next}`);
};

// One refresh at a time: every request that hits a 401 while a refresh is in
// flight waits on the same promise instead of firing its own refresh call.
let refreshPromise = null;

const refreshAccessToken = () => {
  if (!refreshPromise) {
    const refresh = localStorage.getItem('refresh_token');
    const request = refresh
      // Bare axios, not `api`: the refresh call must never pass through the
      // response interceptor below, or an expired refresh token would loop.
      ? axios.post(REFRESH_PATH, { refresh }, { baseURL: API_BASE_URL, timeout: REQUEST_TIMEOUT_MS })
      : Promise.reject(new Error('No refresh token'));

    refreshPromise = request
      .then((res) => {
        localStorage.setItem('access_token', res.data.access);
        if (res.data.refresh) localStorage.setItem('refresh_token', res.data.refresh);
        return res.data.access;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

// Login ('token/') and refresh ('token/refresh/') answer 401 for bad
// credentials; those must surface to the caller, not trigger a refresh.
const isAuthEndpoint = (url = '') => /(^|\/)token\//.test(url);

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;

    if (status !== 401 || !originalRequest || originalRequest._retry || isAuthEndpoint(originalRequest.url)) {
      return Promise.reject(error);
    }

    originalRequest._retry = true;
    try {
      const token = await refreshAccessToken();
      originalRequest.headers.Authorization = `Bearer ${token}`;
      return api(originalRequest);
    } catch {
      redirectToLogin();
      return Promise.reject(error);
    }
  }
);

export default api;
