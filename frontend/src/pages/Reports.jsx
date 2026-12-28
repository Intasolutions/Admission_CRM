import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { reportsApi } from '../api/reports';
import { money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';
import TeamOverview from './reports/TeamOverview';
import Counsellors from './reports/Counsellors';
import { campaignsApi } from '../api/pipelines';
import usePipelines from '../features/pipelines/usePipelines';
import PipelineSelect from '../features/pipelines/PipelineSelect';

const TABLE = { minWidth: 420 };
const Wrap = ({ children, label }) => (
  <div className="glass-card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
    <div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
      <table className="data-table" style={TABLE} aria-label={label}>{children}</table>
    </div>
  </div>
);
const Empty = ({ cols, children }) => <tr><td colSpan={cols} style={{ textAlign: 'center', padding: 20 }}>{children}</td></tr>;
const Bar = ({ percent, color = '#2563eb' }) => (
  <span aria-hidden="true" style={{ display: 'inline-block', width: 90, height: 8, borderRadius: 999, background: 'var(--bg-tertiary, #e2e8f0)', verticalAlign: 'middle' }}>
    <span style={{ display: 'block', width: `${Math.min(100, percent)}%`, height: 8, borderRadius: 999, background: color }} />
  </span>
);

// The funnel is for ONE pipeline (its own selector, starting on the CRM's default) and one team's steps of it.
// With a campaign chosen it is that campaign's pipeline and only the campaign's leads, so the selector is locked.
const Funnel = ({ campaign = null }) => {
  const { pipelines, defaultPipeline } = usePipelines();
  const [team, setTeam] = useState('sales');
  const [chosen, setChosen] = useState('');
  const pipelineId = chosen || (defaultPipeline ? String(defaultPipeline.id) : '');
  const campaignId = campaign ? String(campaign.id) : '';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    reportsApi.funnel(team, pipelineId, campaignId).then((d) => { if (live) { setData(d); setError(''); } }).catch((err) => live && setError(apiErrorMessage(err, 'Could not load the funnel')));
    return () => { live = false; };
  }, [team, pipelineId, campaignId]);
  const campaignPipelineName = data?.campaign_id ? data.pipeline_name : campaign?.default_pipeline_name;
  return (
    <>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>“Reached” counts leads now at or beyond each step. Leads that dropped out are listed below the table.</p>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
        {campaign ? (
          <div>
            <label htmlFor="funnel-pipeline" className="ui-label">Pipeline</label>
            <select id="funnel-pipeline" className="glass-input" style={{ minWidth: 200 }} disabled aria-describedby="funnel-pipeline-note" value="campaign">
              <option value="campaign">{campaignPipelineName || 'The campaign\'s pipeline'}</option>
            </select>
            <p id="funnel-pipeline-note" style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 0' }}>Set by the campaign {campaign.name}.</p>
          </div>
        ) : pipelines.length > 1 && (
          <div>
            <label htmlFor="funnel-pipeline" className="ui-label">Pipeline</label>
            <PipelineSelect id="funnel-pipeline" value={pipelineId} onChange={setChosen} pipelines={pipelines} style={{ minWidth: 200 }} />
          </div>
        )}
        <div role="group" aria-label="Team" style={{ display: 'flex', gap: 8 }}>
          {['sales', 'paperwork'].map((t) => (
            <button key={t} type="button" className={team === t ? 'btn-primary' : 'btn-secondary'} aria-pressed={team === t} onClick={() => setTeam(t)}>{t === 'sales' ? 'Sales team' : 'Paperwork team'}</button>
          ))}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <Wrap label="Funnel">
            <thead><tr><th>Step</th><th>Now here</th><th>Reached</th><th>Of the first step</th></tr></thead>
            <tbody>
              {data.steps.length === 0 && <Empty cols={4}>This team has no steps in this pipeline yet.</Empty>}
              {data.steps.map((s) => <tr key={s.stage}><td>{s.stage}</td><td>{s.now_here}</td><td>{s.reached}</td><td><Bar percent={s.percent_of_first} /> {s.percent_of_first}%</td></tr>)}
            </tbody>
          </Wrap>
          {Object.keys(data.dropped).length > 0 && <p>Dropped out: {Object.entries(data.dropped).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')}.</p>}
        </>
      )}
    </>
  );
};

const Sources = ({ pipelineId, campaignId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { reportsApi.sources(pipelineId, campaignId).then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the sources'))); }, [pipelineId, campaignId]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  return (
    <Wrap label="Lead sources">
      <thead><tr><th>Source</th><th>Leads</th><th>Open</th><th>Converted</th><th>Lost</th><th>Conversion</th></tr></thead>
      <tbody>
        {data.sources.length === 0 && <Empty cols={6}>No leads yet.</Empty>}
        {data.sources.map((s) => <tr key={s.source}><td>{s.label}</td><td>{s.leads}</td><td>{s.open}</td><td>{s.converted}</td><td>{s.lost}</td><td><Bar percent={s.conversion_rate} color="#16a34a" /> {s.conversion_rate}%</td></tr>)}
      </tbody>
    </Wrap>
  );
};

const LostReasons = ({ pipelineId, campaignId }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { reportsApi.lostReasons(pipelineId, campaignId).then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the Lost reasons'))); }, [pipelineId, campaignId]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  const biggest = Math.max(1, ...data.reasons.map((r) => r.count));
  return (
    <>
      <p>Lost: {data.by_kind.lost || 0} · Next intake: {data.by_kind.next_intake || 0} · Domestic: {data.by_kind.domestic || 0}</p>
      <Wrap label="Lost reasons">
        <thead><tr><th>Reason</th><th>Leads</th></tr></thead>
        <tbody>
          {data.reasons.length === 0 && <Empty cols={2}>No Lost leads.</Empty>}
          {data.reasons.map((r) => <tr key={r.reason}><td>{r.reason}</td><td><Bar percent={(r.count / biggest) * 100} color="#dc2626" /> {r.count}</td></tr>)}
        </tbody>
      </Wrap>
    </>
  );
};

const Payouts = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { reportsApi.payouts().then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the payouts'))); }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  return (
    <>
      <h3 style={{ fontSize: 14 }}>Paid per month</h3>
      <Wrap label="Payouts per month">
        <thead><tr><th>Month</th><th>Payments</th><th>Total</th></tr></thead>
        <tbody>
          {data.by_month.length === 0 && <Empty cols={3}>Nothing has been paid yet.</Empty>}
          {data.by_month.map((m) => <tr key={m.month}><td>{m.month}</td><td>{m.payments}</td><td>{money(m.total)}</td></tr>)}
        </tbody>
      </Wrap>
      <h3 style={{ fontSize: 14 }}>Paid per person</h3>
      <Wrap label="Payouts per person">
        <thead><tr><th>Person</th><th>Payments</th><th>Total</th></tr></thead>
        <tbody>
          {data.by_person.length === 0 && <Empty cols={3}>Nothing has been paid yet.</Empty>}
          {data.by_person.map((p) => <tr key={p.user}><td>{p.user}</td><td>{p.payments}</td><td>{money(p.total)}</td></tr>)}
        </tbody>
      </Wrap>
    </>
  );
};

const Evidence = () => {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    reportsApi.evidence(days).then((d) => live && setData(d)).catch((err) => live && setError(apiErrorMessage(err, 'Could not load the proof report')));
    return () => { live = false; };
  }, [days]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  return (
    <>
      <label htmlFor="evidence-days" className="ui-label">Period</label>
      <select id="evidence-days" className="glass-input" style={{ maxWidth: 200, marginBottom: 12 }} value={days} onChange={(e) => { setData(null); setDays(Number(e.target.value)); }}>
        {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
      </select>
      <p><strong>{data.percent_with_proof}%</strong> of {data.changes} stage changes had proof attached.</p>
      <Wrap label="Proof by person">
        <thead><tr><th>Person</th><th>Stage changes</th><th>Without proof</th><th>With proof</th></tr></thead>
        <tbody>
          {data.by_user.length === 0 && <Empty cols={4}>No stage changes in this period.</Empty>}
          {data.by_user.map((u) => <tr key={u.user}><td>{u.user}</td><td>{u.changes}</td><td>{u.without_proof}</td><td>{u.percent_with_proof}%</td></tr>)}
        </tbody>
      </Wrap>
      {data.without_proof.length > 0 && (
        <>
          <h3 style={{ fontSize: 14 }}>Changes made without proof</h3>
          <Wrap label="Changes without proof">
            <thead><tr><th>Lead</th><th>Who</th><th>Change</th><th>When</th></tr></thead>
            <tbody>{data.without_proof.map((g, i) => <tr key={`${g.lead}-${i}`}><td>{g.lead_name}</td><td>{g.user}</td><td>{g.from} → {g.to}</td><td>{new Date(g.when).toLocaleString('en-IN')}</td></tr>)}</tbody>
          </Wrap>
        </>
      )}
    </>
  );
};

const TABS = [
  // `byPipeline`: the tab follows the "All pipelines / one pipeline" filter at the top (the Funnel has its own selector).
  // `byCampaign`: the tab also follows the Campaign filter
  { id: 'team', label: 'Team & campaigns', perm: 'reports.view', Panel: TeamOverview, byPipeline: true, byCampaign: true },
  { id: 'counsellors', label: 'Counsellors', perm: 'calllists.manage', Panel: Counsellors },
  { id: 'funnel', label: 'Funnel', perm: 'reports.view', Panel: Funnel, byCampaign: true, funnel: true },
  { id: 'sources', label: 'Lead sources', perm: 'reports.view', Panel: Sources, byPipeline: true, byCampaign: true },
  { id: 'lost', label: 'Lost reasons', perm: 'reports.lost', Panel: LostReasons, byPipeline: true, byCampaign: true },
  { id: 'payouts', label: 'Payouts', perm: 'finance.view_ledger', Panel: Payouts },
  { id: 'proof', label: 'Proof completeness', perm: 'audit.view', Panel: Evidence },
];

// One Reports screen: each tab is only offered to people who may open it. The server-side tabs (Funnel,
// Lead sources, ...) are computed in the database, so they stay fast and never include leads the user may not see.
const Reports = () => {
  const { can, canAny } = useAuth();
  const [params, setParams] = useSearchParams();
  const { pipelines } = usePipelines();
  const [campaigns, setCampaigns] = useState([]);
  // Only people who may read campaigns ask for them (the server answers 403 otherwise)
  const canListCampaigns = canAny(['leads.view', 'campaigns.view']);
  useEffect(() => {
    if (!canListCampaigns) return undefined;
    let alive = true;
    campaignsApi.list().then((list) => { if (alive) setCampaigns(list); }).catch(() => { if (alive) setCampaigns([]); });
    return () => { alive = false; };
  }, [canListCampaigns]);
  const tabs = useMemo(() => TABS.filter((t) => can(t.perm)), [can]);
  const current = tabs.find((t) => t.id === params.get('tab')) || tabs[0];
  // '' = all pipelines
  const pipelineId = pipelines.some((p) => String(p.id) === params.get('pipeline_id')) ? params.get('pipeline_id') : '';
  // '' = all campaigns
  const campaign = campaigns.find((c) => String(c.id) === params.get('campaign')) || null;
  const campaignId = campaign ? String(campaign.id) : '';
  const filters = (tab, over = {}) => {
    const next = { pipeline_id: pipelineId, campaign: campaignId, ...over };
    return { tab, ...Object.fromEntries(Object.entries(next).filter(([, v]) => v)) };
  };
  // CSV export is gated by the leads.export permission (enforced server-side too).
  const canExport = can('leads.export');
  const [exporting, setExporting] = useState(false);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      // Through `api` (not a plain link) so the Authorization header is sent.
      const res = await api.get('leads/export_csv/', { responseType: 'blob', timeout: 120000, params: pipelineId ? { pipeline_id: pipelineId } : undefined });
      const disposition = res.headers?.['content-disposition'] || '';
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || `leads_export_${new Date().toISOString().slice(0, 10)}.csv`;
      const url = URL.createObjectURL(new Blob([res.data], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('Report exported');
    } catch (err) {
      console.error('Export failed', err);
      toast.error(err?.response?.status === 403
        ? 'Only administrators and managers can export leads.'
        : apiErrorMessage(err, 'Could not export the report. Please try again.'));
    } finally {
      setExporting(false);
    }
  };

  if (!current) return <p>You have no reports available.</p>;
  const { Panel } = current;
  return (
    <div className="page-container">
      <header className="page-header-responsive" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0 }}>Reports</h1>
          <p style={{ color: 'var(--text-secondary)', margin: '4px 0 0' }}>Performance, funnel, sources, payouts and proof checks.</p>
        </div>
        {canExport && (
          <button type="button" className="btn-secondary" onClick={handleExport} disabled={exporting} aria-busy={exporting}
            style={{ display: 'flex', alignItems: 'center', gap: 8, opacity: exporting ? 0.7 : 1, cursor: exporting ? 'wait' : 'pointer' }}>
            <Download size={16} aria-hidden="true" /> {exporting ? 'Exporting…' : 'Export Report'}
          </button>
        )}
      </header>
      <div role="tablist" aria-label="Reports" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {tabs.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={t.id === current.id} className={t.id === current.id ? 'btn-primary' : 'btn-secondary'} onClick={() => setParams(filters(t.id), { replace: true })}>{t.label}</button>
        ))}
      </div>
      {((current.byPipeline && pipelines.length > 1) || (current.byCampaign && campaigns.length > 0)) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16, flexWrap: 'wrap' }}>
          {current.byPipeline && pipelines.length > 1 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label htmlFor="reports-pipeline" className="ui-label" style={{ margin: 0 }}>Pipeline</label>
              <PipelineSelect
                id="reports-pipeline"
                value={pipelineId}
                onChange={(value) => setParams(filters(current.id, { pipeline_id: value }), { replace: true })}
                pipelines={pipelines}
                allowAll
                style={{ maxWidth: 260 }}
              />
            </div>
          )}
          {current.byCampaign && campaigns.length > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label htmlFor="reports-campaign" className="ui-label" style={{ margin: 0 }}>Campaign</label>
              <select
                id="reports-campaign"
                className="glass-input"
                style={{ maxWidth: 260 }}
                value={campaignId}
                onChange={(e) => setParams(filters(current.id, { campaign: e.target.value }), { replace: true })}
              >
                <option value="">All campaigns</option>
                {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
        </div>
      )}
      <div role="tabpanel" aria-label={current.label}>
        {current.funnel
          ? <Panel key={`${current.id}-${campaignId}`} campaign={campaign} />
          : current.byPipeline
            ? <Panel key={`${current.id}-${pipelineId}-${campaignId}`} pipelineId={pipelineId} campaignId={campaignId} />
            : <Panel key={current.id} />}
      </div>
    </div>
  );
};

export default Reports;
