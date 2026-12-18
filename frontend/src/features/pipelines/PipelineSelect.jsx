import React from 'react';
import { pipelineLabel } from '../../api/pipelines';

/**
 * A drop-down of pipelines.
 *  - allowAll: adds "All pipelines" (value '') for filters and reports.
 *  - onlyActive: archived pipelines are left out (new leads, campaign defaults, imports), except the one
 *    that is currently chosen, so an existing record never shows an empty box.
 */
const PipelineSelect = ({
  id, value, onChange, pipelines, allowAll = false, allLabel = 'All pipelines', onlyActive = false,
  disabled = false, className = 'glass-input', style, ariaLabel, title, emptyLabel,
}) => {
  const chosen = value === null || value === undefined ? '' : String(value);
  const shown = onlyActive ? pipelines.filter((p) => p.is_active || String(p.id) === chosen) : pipelines;
  return (
    <select
      id={id}
      className={className}
      style={style}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      value={chosen}
      onChange={(e) => onChange(e.target.value)}
    >
      {allowAll && <option value="">{allLabel}</option>}
      {!allowAll && emptyLabel && <option value="">{emptyLabel}</option>}
      {shown.map((p) => <option key={p.id} value={p.id}>{pipelineLabel(p)}</option>)}
    </select>
  );
};

export default PipelineSelect;
