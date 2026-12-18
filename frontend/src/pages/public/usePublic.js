import { useCallback, useEffect, useState } from 'react';
import { BRAND_NAME } from '../../constants/brand';

// Basic SEO: a title and a description for every public page.
export function usePageMeta(title, description) {
  useEffect(() => {
    if (title) document.title = `${title} · ${BRAND_NAME}`;
    if (description) {
      let tag = document.querySelector('meta[name="description"]');
      if (!tag) { tag = document.createElement('meta'); tag.name = 'description'; document.head.appendChild(tag); }
      tag.content = description.slice(0, 160);
    }
  }, [title, description]);
}

const KEY = 'site_compare';
const MAX = 4;
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };

// The courses a visitor chose to compare (kept in the browser, max 4).
export function useCompare() {
  const [slugs, setSlugs] = useState(read);
  useEffect(() => {
    const onChange = () => setSlugs(read());
    window.addEventListener('site-compare', onChange);
    return () => window.removeEventListener('site-compare', onChange);
  }, []);
  const toggle = useCallback((slug) => {
    const now = read();
    const next = now.includes(slug) ? now.filter((s) => s !== slug) : [...now, slug].slice(0, MAX);
    localStorage.setItem(KEY, JSON.stringify(next));
    window.dispatchEvent(new Event('site-compare'));
  }, []);
  return { slugs, toggle, full: slugs.length >= MAX };
}

// Load something from the public API with loading / error state.
export function useLoad(loader, deps) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    loader().then((data) => { if (!cancelled) setState({ loading: false, error: null, data }); })
      .catch((err) => { if (!cancelled) setState({ loading: false, error: err?.response?.status === 404 ? 'notfound' : 'failed', data: null }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}
