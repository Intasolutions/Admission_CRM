import { useCallback, useEffect, useMemo, useState } from 'react';
import { activePipelines, defaultPipelineOf, pipelinesApi } from '../../api/pipelines';

/**
 * The list of pipelines (everyone signed in may read it).
 * Returns { pipelines, active, defaultPipeline, loading, error, reload }.
 * It is fetched on every mount (it is small), so it is never stale after a sign-out and sign-in.
 */
export function usePipelines() {
  const [state, setState] = useState({ pipelines: [], loading: true, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    pipelinesApi.list()
      .then((pipelines) => { if (alive) setState({ pipelines, loading: false, error: null }); })
      .catch((error) => { if (alive) setState({ pipelines: [], loading: false, error }); });
    return () => { alive = false; };
  }, [tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const { pipelines } = state;
  const active = useMemo(() => activePipelines(pipelines), [pipelines]);
  const defaultPipeline = useMemo(() => defaultPipelineOf(pipelines), [pipelines]);
  return { ...state, active, defaultPipeline, reload };
}

export default usePipelines;
