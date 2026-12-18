import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, ListChecks, Users, Workflow } from 'lucide-react';
import { pipelinesApi } from '../api/pipelines';
import usePipelines from '../features/pipelines/usePipelines';
import PipelineFieldsTab from '../features/pipelines/PipelineFieldsTab';
import LeadStageSettings from './LeadStageSettings';

const TABS = [
  { key: 'stages', label: 'Stages', icon: Workflow },
  { key: 'fields', label: 'Fields', icon: ListChecks },
];

// The plain-words checks the server runs on a pipeline ("No Lost stage, so ...")
const HealthPanel = ({ pipelineId, refreshKey }) => {
  const [state, setState] = useState({ id: null, list: null });

  useEffect(() => {
    let alive = true;
    pipelinesApi.health(pipelineId)
      .then((list) => { if (alive) setState({ id: pipelineId, list }); })
      .catch(() => { if (alive) setState({ id: pipelineId, list: null }); });
    return () => { alive = false; };
  }, [pipelineId, refreshKey]);

  if (state.id !== pipelineId || state.list === null) return null;
  if (state.list.length === 0) {
    return (
      <div className="rbac-banner rbac-banner--info" role="status" aria-label="Pipeline check">
        <CheckCircle2 size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
        <span>Everything this pipeline needs is in place.</span>
      </div>
    );
  }
  return (
    <section aria-label="Pipeline check" style={{ display: 'flex', flexDirection: 'column' }}>
      {state.list.map((item, i) => (
        <div key={`${i}-${item.message}`} className={`rbac-banner rbac-banner--${item.level === 'warning' ? 'warning' : 'info'}`} role="note">
          {item.level === 'warning'
            ? <AlertTriangle size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
            : <Info size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />}
          <span>{item.message}</span>
        </div>
      ))}
    </section>
  );
};

/** Settings > Pipelines > one pipeline: its health check, its stages and its fields. */
const PipelineDetail = () => {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { pipelines, loading } = usePipelines();
  const [healthKey, setHealthKey] = useState(0);
  const tabRefs = useRef({});

  const tab = TABS.some((t) => t.key === params.get('tab')) ? params.get('tab') : 'stages';
  const pipeline = pipelines.find((p) => String(p.id) === String(id));
  const refreshHealth = useCallback(() => setHealthKey((n) => n + 1), []);

  const selectTab = (key) => setParams({ tab: key }, { replace: true });
  const onTabKeyDown = (e) => {
    const i = TABS.findIndex((t) => t.key === tab);
    let next = null;
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
    if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = TABS.length - 1;
    if (next === null) return;
    e.preventDefault();
    const key = TABS[next].key;
    selectTab(key);
    tabRefs.current[key]?.focus();
  };

  if (loading) return <div className="page-container"><p role="status">Loading pipeline…</p></div>;

  if (!pipeline) {
    return (
      <div className="page-container">
        <div className="glass-card" role="alert" style={{ padding: 32, maxWidth: 560 }}>
          <h1 style={{ fontSize: '22px', marginBottom: 8 }}>Pipeline not found</h1>
          <p style={{ color: 'var(--text-secondary)' }}>This pipeline does not exist, or you cannot see it.</p>
          <Link to="/settings/pipelines" className="btn-secondary" style={{ display: 'inline-flex', marginTop: 12 }}>
            <ArrowLeft size={16} aria-hidden="true" /> Back to pipelines
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container">
      <div className="page-header-responsive" style={{ marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
          <Link to="/settings/pipelines" className="icon-btn" aria-label="Back to pipelines">
            <ArrowLeft size={20} aria-hidden="true" />
          </Link>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '28px', marginBottom: 4, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              {pipeline.name}
              {pipeline.is_default && <span className="badge badge-indigo" style={{ textTransform: 'none' }}>Default</span>}
              {!pipeline.is_active && <span className="badge badge-amber" style={{ textTransform: 'none' }}>Archived</span>}
            </h1>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>
              {pipeline.description || 'The stages a lead moves through, and the details staff fill in, for this pipeline.'}
            </p>
          </div>
        </div>
      </div>

      {(pipeline.campaign_count || 0) > 1 && (
        <div className="rbac-banner rbac-banner--warning" role="note" aria-label="Shared pipeline">
          <Users size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            Shared with {pipeline.campaign_count} campaigns: {pipeline.campaigns.map((c) => c.name).join(', ')}.
            {' '}Changes to its stages affect all of them.
          </span>
        </div>
      )}
      {pipeline.campaign_count === 1 && (
        <p style={{ color: 'var(--text-secondary)', margin: '0 0 12px', fontSize: 13 }}>
          Used by the campaign <strong>{pipeline.campaigns[0].name}</strong>.
        </p>
      )}

      <HealthPanel pipelineId={pipeline.id} refreshKey={healthKey} />

      <div role="tablist" aria-label="Pipeline settings" className="rbac-tabs" onKeyDown={onTabKeyDown}>
        {TABS.map((t) => {
          const Icon = t.icon;
          const selected = t.key === tab;
          return (
            <button
              key={t.key}
              ref={(el) => { tabRefs.current[t.key] = el; }}
              type="button"
              role="tab"
              id={`pipeline-tab-${t.key}`}
              aria-selected={selected}
              aria-controls={`pipeline-panel-${t.key}`}
              tabIndex={selected ? 0 : -1}
              className={`rbac-tab ${selected ? 'is-active' : ''}`}
              onClick={() => selectTab(t.key)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      <div role="tabpanel" id={`pipeline-panel-${tab}`} aria-labelledby={`pipeline-tab-${tab}`}>
        {tab === 'stages'
          ? <LeadStageSettings key={pipeline.id} pipelineId={pipeline.id} onChanged={refreshHealth} />
          : <PipelineFieldsTab key={pipeline.id} pipelineId={pipeline.id} onChanged={refreshHealth} />}
      </div>
    </div>
  );
};

export default PipelineDetail;
