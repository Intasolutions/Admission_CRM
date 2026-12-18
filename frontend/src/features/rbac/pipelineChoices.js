import { useEffect, useState } from 'react';
import { pipelinesApi } from '../../api/pipelines';

// The pipelines a role or a person may work in. Nothing ticked = every pipeline (the default, and what Admin always has).

export const usePipelineChoices = () => {
  const [list, setList] = useState([]);
  useEffect(() => {
    let alive = true;
    pipelinesApi.list().then((rows) => { if (alive) setList(rows.filter((p) => p.is_active !== false)); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return list;
};

// Same ticks, whatever the order
export const samePipelines = (a, b) => [...(a || [])].sort((x, y) => x - y).join(',') === [...(b || [])].sort((x, y) => x - y).join(',');

export const pipelineNames = (ids, choices) => {
  if (!ids || !ids.length) return 'All pipelines';
  return ids.map((id) => choices.find((p) => p.id === id)?.name || `#${id}`).join(', ');
};
