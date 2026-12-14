import { useCallback, useEffect, useState } from 'react';
import rbacApi from '../../api/rbac';
import { buildCatalogIndex } from './catalog';

// The catalog is static per deployment: fetch once per page load and share it.
let cached = null;

export function loadCatalogIndex(force = false) {
  if (!cached || force) {
    const promise = rbacApi.getCatalog().then(buildCatalogIndex);
    cached = promise;
    promise.catch(() => {
      if (cached === promise) cached = null;
    });
  }
  return cached;
}

export function useRbacCatalog(enabled = true) {
  const [state, setState] = useState({ index: null, error: null, loading: enabled });

  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    loadCatalogIndex()
      .then((index) => {
        if (alive) setState({ index, error: null, loading: false });
      })
      .catch((error) => {
        if (alive) setState({ index: null, error, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [enabled]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    loadCatalogIndex(true)
      .then((index) => setState({ index, error: null, loading: false }))
      .catch((error) => setState({ index: null, error, loading: false }));
  }, []);

  return { ...state, reload };
}
