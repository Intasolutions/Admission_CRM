import React from 'react';

// Checkbox list of pipelines. Nothing ticked = every pipeline.
const PipelineAccess = ({ value = [], onChange, choices, disabled = false, legend, hint, idPrefix = 'pipeline-access' }) => {
  const toggle = (id) => {
    const next = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
    onChange(next);
  };
  return (
    <fieldset className="rbac-scope" disabled={disabled} data-testid={`${idPrefix}-fieldset`}>
      <legend className="ui-label">{legend}</legend>
      <p className="rbac-muted" style={{ margin: '4px 0 8px' }}>
        {hint || 'Tick the pipelines they can work in. Tick none to allow every pipeline.'}
      </p>
      {choices.length === 0 ? (
        <p className="rbac-muted">Loading pipelines…</p>
      ) : (
        <div className="rbac-scope-grid">
          {choices.map((p) => (
            <label key={p.id} className={`rbac-scope-option ${value.includes(p.id) ? 'is-selected' : ''}`}>
              <input
                type="checkbox"
                checked={value.includes(p.id)}
                onChange={() => toggle(p.id)}
                data-testid={`${idPrefix}-${p.id}`}
              />
              <span>
                <span className="rbac-scope-label">{p.name}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {value.length === 0 && <p className="rbac-muted" style={{ margin: '8px 0 0' }}>Right now: all pipelines.</p>}
    </fieldset>
  );
};

export default PipelineAccess;
