import { useEffect, useState } from 'react';
import { stageLibraryApi } from '../../api/stageLibrary';

/**
 * Search the Stage library as the person types (waits a moment after the last key, ignores answers that arrive late).
 * `filters` = { kind, team, unused, include_archived, pipeline_id }. Returns { rows, loading, error, reload }.
 */
export default function useStageSearch(query, filters = {}, refreshKey = 0, delay = 220) {
  const [state, setState] = useState({ key: null, rows: [], error: '' });
  const [tick, setTick] = useState(0);
  const filterKey = JSON.stringify(filters);
  const key = `${query.trim()}|${filterKey}|${tick}|${refreshKey}`;

  useEffect(() => {
    let alive = true;
    const timer = setTimeout(() => {
      const params = { ...JSON.parse(filterKey) };
      if (query.trim()) params.q = query.trim();
      stageLibraryApi.list(params)
        .then((rows) => { if (alive) setState({ key, rows, error: '' }); })
        .catch(() => { if (alive) setState({ key, rows: [], error: 'The Stage library could not be loaded.' }); });
    }, delay);
    return () => { alive = false; clearTimeout(timer); };
  }, [key, query, filterKey, delay]);

  return { rows: state.rows, loading: state.key !== key, error: state.error, reload: () => setTick((n) => n + 1) };
}
