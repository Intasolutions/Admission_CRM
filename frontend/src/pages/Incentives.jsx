import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { incentivesApi, money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';

const PCT = [
  ['marketer_pct', 'Marketer %'], ['sales_pct', 'Sales %'], ['paperwork_pct', 'Paperwork %'], ['admin_pct', 'Admin / company %'],
  ['b2b_tier1_pct', 'Partner tier 1 %'], ['b2b_tier2_pct', 'Partner tier 2 %'],
];
// The rule currently in force for a course, or the default rule when that course has none of its own
const ruleFor = (rules, course) => rules.find((r) => String(r.course ?? '') === String(course ?? '')) || rules.find((r) => r.course == null) || null;
// Start the form from the live rule so changing one percentage never silently zeroes the others (partner rates included)
const startFrom = (form, rule) => (rule ? { ...form, ...Object.fromEntries(PCT.map(([key]) => [key, String(Number(rule[key]))])) } : form);

const blankRule = { course: '', marketer_pct: '0', sales_pct: '0', paperwork_pct: '0', admin_pct: '0', b2b_tier1_pct: '0', b2b_tier2_pct: '0' };

const Summary = () => {
  const [s, setS] = useState(null);
  useEffect(() => { incentivesApi.master().then(setS).catch(() => {}); }, []);
  if (!s) return null;
  const tile = (label, value) => (
    <div className="glass-card" style={{ padding: 14 }}><div className="ui-label">{label}</div><div style={{ fontSize: 20, fontWeight: 800 }}>{value}</div></div>
  );
  return (
    <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', marginBottom: 20 }}>
      {tile('Conversions', s.conversions)}
      {tile('Owed to staff', money(s.payable_total))}
      {tile('Paid out', money(s.paid_total))}
      {tile('Kept by company', money(s.company_total))}
      {tile('Waiting for your decision', `${s.awaiting_allocation_leads} lead(s)`)}
    </div>
  );
};

const Courses = () => {
  const [courses, setCourses] = useState([]);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const load = useCallback(() => incentivesApi.courses().then(setCourses).catch(() => toast.error('Could not load courses')), []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try { await incentivesApi.saveCourse({ name: name.trim(), commissionable_amount: amount || '0' }); setName(''); setAmount(''); load(); toast.success('Course added'); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not add the course')); }
  };
  const update = async (course, patch) => {
    try { await incentivesApi.saveCourse({ id: course.id, ...patch }); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not save')); }
  };

  return (
    <section aria-labelledby="inc-courses">
      <h2 id="inc-courses" style={{ fontSize: 16 }}>Courses and the amount that is shared</h2>
      <form onSubmit={add} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <input className="glass-input" style={{ flex: '2 1 200px' }} placeholder="Course name" aria-label="Course name" value={name} onChange={(e) => setName(e.target.value)} />
        <input className="glass-input" style={{ flex: '1 1 140px' }} type="number" min="0" step="0.01" placeholder="Amount" aria-label="Amount that is shared" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <button className="btn-primary" type="submit">Add course</button>
      </form>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 480 }}>
            <thead><tr><th>Course</th><th>Amount</th><th>Active</th></tr></thead>
            <tbody>
              {courses.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}>No courses yet.</td></tr>}
              {courses.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>
                    <input className="glass-input" style={{ width: 140 }} type="number" min="0" step="0.01" aria-label={`Amount for ${c.name}`}
                      defaultValue={c.commissionable_amount} onBlur={(e) => { if (e.target.value !== String(c.commissionable_amount)) update(c, { commissionable_amount: e.target.value || '0' }); }} />
                  </td>
                  <td><input type="checkbox" aria-label={`${c.name} is active`} checked={c.is_active} onChange={(e) => update(c, { is_active: e.target.checked })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

const Rules = () => {
  const [rules, setRules] = useState([]);
  const [courses, setCourses] = useState([]);
  const [form, setForm] = useState(blankRule);
  const load = useCallback(() => {
    incentivesApi.rules().then((data) => {
      setRules(data);
      setForm((current) => startFrom(current, ruleFor(data, current.course)));
    }).catch(() => toast.error('Could not load the split rules'));
    incentivesApi.courses().then(setCourses).catch(() => {});
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const total = ['marketer_pct', 'sales_pct', 'paperwork_pct', 'admin_pct'].reduce((sum, k) => sum + Number(form[k] || 0), 0);

  const save = async (e) => {
    e.preventDefault();
    try {
      await incentivesApi.saveRule({ ...form, course: form.course || null });
      toast.success('Saved as a new version. Earlier conversions keep the old rule.');
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the rule')); }
  };

  return (
    <section aria-labelledby="inc-rules" style={{ marginTop: 28 }}>
      <h2 id="inc-rules" style={{ fontSize: 16 }}>How the amount is split</h2>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>Marketer + Sales + Paperwork + Admin must add up to exactly 100. Leave the course empty to set the default for every course.</p>
      <form onSubmit={save} className="glass-card" style={{ padding: 16, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        <div>
          <label htmlFor="rule-course" className="ui-label">Applies to</label>
          <select id="rule-course" className="glass-input" value={form.course} onChange={(e) => setForm(startFrom({ ...form, course: e.target.value }, ruleFor(rules, e.target.value)))}>
            <option value="">All courses (default)</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        {PCT.map(([key, label]) => (
          <div key={key}>
            <label htmlFor={`rule-${key}`} className="ui-label">{label}</label>
            <input id={`rule-${key}`} className="glass-input" type="number" min="0" max="100" step="0.01" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
          </div>
        ))}
        <div style={{ alignSelf: 'end' }}>
          <div role="status" style={{ marginBottom: 6, fontWeight: 700, color: Math.abs(total - 100) < 0.005 ? 'var(--success, #16a34a)' : 'var(--danger, #dc2626)' }}>Total: {total}</div>
          <button className="btn-primary" type="submit">Save new version</button>
        </div>
      </form>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden', marginTop: 12 }}>
        <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 760 }}>
            <thead><tr><th>Applies to</th><th>Version</th><th>Marketer</th><th>Sales</th><th>Paperwork</th><th>Admin</th><th>Partner T1</th><th>Partner T2</th></tr></thead>
            <tbody>
              {rules.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 20 }}>No rule saved yet. Conversions need one.</td></tr>}
              {rules.map((r) => (
                <tr key={r.id}><td>{r.course_name || 'All courses'}</td><td>v{r.version}</td><td>{r.marketer_pct}%</td><td>{r.sales_pct}%</td><td>{r.paperwork_pct}%</td><td>{r.admin_pct}%</td><td>{r.b2b_tier1_pct}%</td><td>{r.b2b_tier2_pct}%</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

const AllocationCard = ({ row, onDone }) => {
  const [percents, setPercents] = useState(() => Object.fromEntries(row.contributors.map((c) => [c.user, ''])));
  const [reason, setReason] = useState('');
  const sum = Object.values(percents).reduce((a, v) => a + Number(v || 0), 0);

  const submit = async (company) => {
    const splits = company ? [] : row.contributors.filter((c) => Number(percents[c.user]) > 0).map((c) => ({ user: c.user, percent: percents[c.user] }));
    try {
      await incentivesApi.allocate({ lead: row.lead, team: row.team, splits, reason, company });
      toast.success('Decision saved');
      onDone();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the decision')); }
  };

  return (
    <div className="glass-card" style={{ padding: 16, marginBottom: 12 }}>
      <strong>{row.lead_name}</strong> — {row.team} share, {money(row.share_amount)} ({row.share_percent}%)
      <div style={{ marginTop: 8 }}>
        {row.contributors.map((c) => (
          <div key={c.user} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 6, flexWrap: 'wrap' }}>
            <span style={{ flex: '1 1 200px' }}>{c.username} <span style={{ color: 'var(--text-secondary)' }}>({c.stage_changes} stage changes, {c.uploads} uploads, {c.calls} calls, {c.notes} notes)</span></span>
            <input className="glass-input" style={{ width: 100 }} type="number" min="0" max="100" step="0.01" aria-label={`Percent for ${c.username}`}
              value={percents[c.user]} onChange={(e) => setPercents({ ...percents, [c.user]: e.target.value })} />%
          </div>
        ))}
        {row.contributors.length === 0 && <p style={{ color: 'var(--text-secondary)' }}>No staff member worked on this seat, so you can keep the share in the company.</p>}
      </div>
      <input className="glass-input" style={{ marginTop: 8 }} placeholder="Why this split? (required)" aria-label="Reason for this split" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="btn-primary" disabled={Math.abs(sum - 100) > 0.005 || !reason.trim()} onClick={() => submit(false)}>Save split (total {sum})</button>
        <button type="button" className="btn-secondary" disabled={!reason.trim()} onClick={() => submit(true)}>Keep with the company</button>
      </div>
    </div>
  );
};

const Allocation = () => {
  const [rows, setRows] = useState(null);
  const load = useCallback(() => incentivesApi.needsAllocation().then(setRows).catch(() => toast.error('Could not load')), []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  return (
    <section aria-labelledby="inc-alloc" style={{ marginTop: 28 }}>
      <h2 id="inc-alloc" style={{ fontSize: 16 }}>Shares waiting for your decision</h2>
      <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>Several people worked on these seats. Choose who earns the share. Nothing can be paid until you decide.</p>
      {rows && rows.length === 0 && <p>Nothing is waiting.</p>}
      {rows?.map((r) => <AllocationCard key={`${r.lead}-${r.team}`} row={r} onDone={load} />)}
    </section>
  );
};

const Incentives = () => {
  const navigate = useNavigate();
  const { can } = useAuth();
  return (
    <div className="page-container" style={{ maxWidth: 1000, margin: '0 auto' }}>
      <button type="button" className="btn-secondary" onClick={() => navigate('/settings')} style={{ marginBottom: 12 }}><ArrowLeft size={16} aria-hidden="true" /> Settings</button>
      <h1 style={{ marginTop: 0 }}>Incentives</h1>
      {can('incentives.view_all') && <Summary />}
      {can('incentives.configure') && <><Courses /><Rules /></>}
      {can('incentives.allocate') && <Allocation />}
    </div>
  );
};

export default Incentives;
