// The only place that talks to the CRM server. Every rule (proof, Sales/Paperwork wall, masking) lives on the
// server; this file just sends requests and turns the server's answers into plain text for the screen.
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

const K_ACCESS = 'crm.access';
const K_REFRESH = 'crm.refresh';
const K_SERVER = 'crm.server';

let serverUrl = '';
let accessToken: string | null = null;
let refreshToken: string | null = null;
let onSignedOut: () => void = () => {};

export class ApiError extends Error {
  status: number;
  data: unknown;
  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** While developing with Expo Go the phone already knows the PC's address (it loads the app from it): use it. */
export function guessServer(): string {
  const host = (Constants.expoConfig?.hostUri || '').split(':')[0];
  if (process.env.EXPO_PUBLIC_API_URL) return process.env.EXPO_PUBLIC_API_URL;
  return host ? `http://${host}:8001` : 'http://192.168.1.1:8001';
}

export function cleanServer(value: string): string {
  let v = value.trim().replace(/\/+$/, '').replace(/\/api$/i, '');
  if (v && !/^https?:\/\//i.test(v)) v = `http://${v}`;
  return v;
}

export function getServer() {
  return serverUrl;
}

export async function loadSession() {
  serverUrl = (await SecureStore.getItemAsync(K_SERVER)) || guessServer();
  accessToken = await SecureStore.getItemAsync(K_ACCESS);
  refreshToken = await SecureStore.getItemAsync(K_REFRESH);
  return Boolean(refreshToken || accessToken);
}

export async function setServer(value: string) {
  serverUrl = cleanServer(value) || guessServer();
  await SecureStore.setItemAsync(K_SERVER, serverUrl);
}

export function setSignedOutHandler(fn: () => void) {
  onSignedOut = fn;
}

async function saveTokens(access: string | null, refresh?: string | null) {
  accessToken = access;
  if (refresh !== undefined) refreshToken = refresh;
  if (access) await SecureStore.setItemAsync(K_ACCESS, access);
  else await SecureStore.deleteItemAsync(K_ACCESS);
  if (refresh !== undefined) {
    if (refresh) await SecureStore.setItemAsync(K_REFRESH, refresh);
    else await SecureStore.deleteItemAsync(K_REFRESH);
  }
}

/** The server's error body in one readable sentence. */
export function errorText(data: unknown, fallback = 'Something went wrong. Try again.'): string {
  if (!data) return fallback;
  if (typeof data === 'string') return data.length > 300 ? fallback : data;
  if (Array.isArray(data)) return data.map((d) => errorText(d, '')).filter(Boolean).join(' ') || fallback;
  if (typeof data === 'object') {
    const o = data as Record<string, unknown>;
    if (o.detail) return errorText(o.detail, fallback);
    if (o.error) return errorText(o.error, fallback);
    const parts = Object.entries(o).map(([k, v]) => {
      const t = errorText(v, '');
      return k === 'non_field_errors' || k === 'detail' ? t : t ? `${k.replace(/_/g, ' ')}: ${t}` : '';
    });
    return parts.filter(Boolean).join(' ') || fallback;
  }
  return fallback;
}

async function rawFetch(path: string, init: RequestInit): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers as Record<string, string>) };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(`${serverUrl}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(`Cannot reach the server at ${serverUrl}. Check the Wi-Fi and the server address.`, 0, null);
  }
}

let refreshing: Promise<boolean> | null = null;
async function refreshAccess(): Promise<boolean> {
  if (!refreshToken) return false;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${serverUrl}/api/token/refresh/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ refresh: refreshToken }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      await saveTokens(data.access, data.refresh ?? undefined);
      return true;
    } catch {
      return false;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

type Options = { method?: string; body?: unknown; form?: FormData; query?: Record<string, string | number | boolean | undefined | null> };

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  let url = path;
  if (opts.query) {
    const qs = Object.entries(opts.query)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    if (qs) url += (url.includes('?') ? '&' : '?') + qs;
  }
  const init: RequestInit = { method: opts.method || 'GET' };
  if (opts.form) init.body = opts.form;
  else if (opts.body !== undefined) {
    init.body = JSON.stringify(opts.body);
    init.headers = { 'Content-Type': 'application/json' };
  }
  let res = await rawFetch(url, init);
  if (res.status === 401 && path !== '/api/token/') {
    if (await refreshAccess()) res = await rawFetch(url, init);
    else {
      await signOutLocal();
      throw new ApiError('Your session ended. Sign in again.', 401, null);
    }
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) throw new ApiError(errorText(data, `The server answered ${res.status}.`), res.status, data);
  return data as T;
}

export async function signIn(username: string, password: string) {
  const data = await api<{ access: string; refresh: string }>('/api/token/', { method: 'POST', body: { username: username.trim(), password } });
  await saveTokens(data.access, data.refresh);
}

export async function signOutLocal() {
  await saveTokens(null, null);
  onSignedOut();
}

export async function signOut() {
  const refresh = refreshToken;
  try {
    if (refresh) await api('/api/token/blacklist/', { method: 'POST', body: { refresh } });
  } catch {
    /* signing out must always work, even offline */
  }
  await signOutLocal();
}

/** A file picked on the phone, ready for a multipart upload. */
export type Picked = { uri: string; name: string; type: string };

export function fileForm(fields: Record<string, string>, file: Picked): FormData {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  // React Native's FormData accepts this shape for files
  form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  return form;
}
