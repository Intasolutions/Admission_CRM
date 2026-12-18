import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { reportsApi } from '../api/reports';
import { money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';

const Card = ({ label, value, hint, to, tone }) => {
  const body = (
    <div className="glass-card" style={{ padding: 16, height: '100%', borderLeft: tone ? `4px solid ${tone}` : undefined }}>
      <div className="ui-label">{label}</div>
      <div style={{ fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{hint}</div>}
    </div>
  );
  return to ? <Link to={to} style={{ textDecoration: 'none', color: 'inherit' }}>{body}</Link> : body;
};

const GRID = { display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', marginBottom: 16 };
const TITLES = {
  admin: 'Company overview', manager: 'Team overview', sales: 'My sales work', paperwork: 'Paperwork desk',
  marketer: 'My leads and earnings', finance: 'Payments overview', staff: 'Overview',
};
// The team that works a stage (a real pipeline is a different thing)
const TEAM_LABEL = { sales: 'Sales team', paperwork: 'Paperwork team', none: 'Any team' };

// What each role sees first. One server call; the numbers are already limited to the leads this person may see.
const RoleOverview = ({ pipelineId = '', campaignId = '' }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    reportsApi.overview(pipelineId, campaignId).then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load the overview')));
  }, [pipelineId, campaignId]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status" style={{ color: 'var(--text-secondary)' }}>Loading overview…</p>;

  const { leads, mine, followups, earnings, money: cash, team, partners, by_stage: byStage, kind } = data;
  const showLeads = kind !== 'finance';
  const biggest = Math.max(1, ...byStage.map((s) => s.count));
  return (
    <section aria-label="Overview" data-kind={kind} style={{ marginBottom: 24 }}>
      <h2 style={{ fontSize: 16, margin: '0 0 12px' }}>{TITLES[kind] || 'Overview'}</h2>

      {showLeads && (
        <div style={GRID}>
          <Card label="Leads in view" value={leads.total} hint={`${leads.new_7d} new this week`} />
          <Card label="Open" value={leads.open} hint={leads.stuck ? `${leads.stuck} untouched for 7+ days` : 'Nothing stuck'} tone={leads.stuck ? '#f59e0b' : undefined} />
          <Card label="Converted" value={leads.converted} hint={`${leads.conversion_rate}% of leads`} tone="#16a34a" />
          {(kind === 'admin' || kind === 'manager') && <Card label="Lost or deferred" value={leads.lost} />}
          {kind === 'sales' && <Card label="My open leads" value={mine.open} hint={`${mine.converted_30d} converted in 30 days`} to="/leads" />}
          {kind === 'sales' && <Card label="Shared queue" value={data.queue} hint="Waiting to be claimed" to="/leads" tone={data.queue ? '#2563eb' : undefined} />}
          {followups && <Card label="Follow-ups overdue" value={followups.overdue} hint={`${followups.today} due today`} tone={followups.overdue ? '#dc2626' : undefined} to="/tasks" />}
        </div>
      )}

      {earnings && (
        <div style={GRID}>
          <Card label="My earnings waiting" value={money(earnings.payable)} to="/my-earnings" />
          <Card label="My earnings paid" value={money(earnings.paid)} to="/my-earnings" />
        </div>
      )}

      {cash && (
        <div style={GRID}>
          <Card label="Payable now" value={money(cash.payable)} hint={`${cash.people_owed} people to pay`} to="/finance" tone="#2563eb" />
          <Card label="Waiting for Admin to decide" value={money(cash.awaiting_allocation)} hint={`${cash.awaiting_allocation_entries} shares`} tone={cash.awaiting_allocation_entries ? '#f59e0b' : undefined} />
          <Card label="Paid in the last 30 days" value={money(cash.paid_30d)} />
          <Card label="Paid in total" value={money(cash.paid_total)} />
          {partners && <Card label="Active partner referrals" value={partners.active_referrals} hint={`${partners.partners} partners`} />}
        </div>
      )}

      {showLeads && byStage.length > 0 && (
        <div className="glass-card" style={{ padding: 16, marginBottom: 16 }}>
          <h3 style={{ fontSize: 14, marginTop: 0 }}>Leads by stage</h3>
          <ul aria-label="Leads by stage" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
            {byStage.map((s) => (
              <li key={`${s.stage}-${s.pipeline}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 200px) 1fr 48px', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <span>{s.stage} <span style={{ color: 'var(--text-secondary)', fontSize: 11 }}>({TEAM_LABEL[s.pipeline] || s.pipeline})</span></span>
                <span aria-hidden="true" style={{ background: 'var(--bg-tertiary, #e2e8f0)', borderRadius: 999, height: 8 }}>
                  <span style={{ display: 'block', width: `${(s.count / biggest) * 100}%`, height: 8, borderRadius: 999, background: '#2563eb' }} />
                </span>
                <strong style={{ textAlign: 'right' }}>{s.count}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      {team && team.length > 0 && (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
            <table className="data-table" style={{ minWidth: 360 }}>
              <caption style={{ textAlign: 'left', padding: '12px 16px', fontWeight: 700 }}>Team workload</caption>
              <thead><tr><th>Person</th><th>Open leads</th><th>Converted (30 days)</th></tr></thead>
              <tbody>{team.map((t) => <tr key={t.user}><td>{t.user}</td><td>{t.open}</td><td>{t.converted_30d}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};

export default RoleOverview;
