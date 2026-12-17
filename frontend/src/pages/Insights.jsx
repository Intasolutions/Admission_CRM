import React, { useEffect, useMemo, useState } from 'react';
import { reportsApi } from '../api/reports';
import { money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';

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

const Funnel = () => {
  const [pipeline, setPipeline] = useState('sales');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    reportsApi.funnel(pipeline).then((d) => { if (live) { setData(d); setError(''); } }).catch((err) => live && setError(apiErrorMessage(err, 'Could not load the funnel')));
    return () => { live = false; };
  }, [pipeline]);
  return (
    <>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>“Reached” counts leads now at or beyond each step. Leads that dropped out are listed below the table.</p>
      <div role="group" aria-label="Pipeline" style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {['sales', 'paperwork'].map((p) => (
          <button key={p} type="button" className={pipeline === p ? 'btn-primary' : 'btn-secondary'} aria-pressed={pipeline === p} onClick={() => setPipeline(p)}>{p === 'sales' ? 'Sales pipeline' : 'Paperwork pipeline'}</button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <Wrap label="Funnel">
            <thead><tr><th>Step</th><th>Now here</th><th>Reached</th><th>Of the first step</th></tr></thead>
            <tbody>
              {data.steps.length === 0 && <Empty cols={4}>This pipeline has no steps yet.</Empty>}
              {data.steps.map((s) => <tr key={s.stage}><td>{s.stage}</td><td>{s.now_here}</td><td>{s.reached}</td><td><Bar percent={s.percent_of_first} /> {s.percent_of_first}%</td></tr>)}
            </tbody>
          </Wrap>
          {Object.keys(data.dropped).length > 0 && <p>Dropped out: {Object.entries(data.dropped).map(([k, n]) => `${n} ${k.replace('_', ' ')}`).join(', ')}.</p>}
        </>
      )}
    </>
  );
};

const Sources = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { reportsApi.sources().then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the sources'))); }, []);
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

const LostReasons = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { reportsApi.lostReasons().then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the Lost reasons'))); }, []);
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
  { id: 'funnel', label: 'Funnel', perm: 'reports.view', Panel: Funnel },
  { id: 'sources', label: 'Lead sources', perm: 'reports.view', Panel: Sources },
  { id: 'lost', label: 'Lost reasons', perm: 'reports.lost', Panel: LostReasons },
  { id: 'payouts', label: 'Payouts', perm: 'finance.view_ledger', Panel: Payouts },
  { id: 'proof', label: 'Proof completeness', perm: 'audit.view', Panel: Evidence },
];

// Reports are computed on the server, so they stay fast and never include leads the user may not see.
const Insights = () => {
  const { can } = useAuth();
  const tabs = useMemo(() => TABS.filter((t) => can(t.perm)), [can]);
  const [active, setActive] = useState(null);
  const current = tabs.find((t) => t.id === active) || tabs[0];
  if (!current) return <p>You have no reports available.</p>;
  const { Panel } = current;
  return (
    <div className="page-container">
      <h1>Insights</h1>
      <div role="tablist" aria-label="Reports" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {tabs.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={t.id === current.id} className={t.id === current.id ? 'btn-primary' : 'btn-secondary'} onClick={() => setActive(t.id)}>{t.label}</button>
        ))}
      </div>
      <div role="tabpanel" aria-label={current.label}><Panel key={current.id} /></div>
    </div>
  );
};

export default Insights;
