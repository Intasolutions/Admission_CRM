import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { apiErrorMessage } from '../../api/errors';
import { talkTime, targetsApi, teamReportApi } from '../../api/manager';
import { callLine } from '../../constants/callDetails';
import { useAuth } from '../../context/AuthContext';

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

const Table = ({ label, head, children }) => (
  <div className="glass-card" style={{ padding: 0, overflow: 'hidden', marginBottom: 16 }}>
    <div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
      <table className="data-table" style={{ minWidth: 520 }} aria-label={label}>
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  </div>
);

// The admissions target that applies to every sales person without one of their own
const Target = ({ onSaved }) => {
  const [existing, setExisting] = useState(null);
  const [value, setValue] = useState('');
  useEffect(() => {
    targetsApi.list().then((list) => {
      const found = list.find((t) => !t.user && t.kind === 'admissions' && t.period === 'month') || null;
      setExisting(found);
      setValue(found ? String(found.value) : '');
    }).catch(() => {});
  }, []);
  const save = async (e) => {
    e.preventDefault();
    try {
      setExisting(await targetsApi.save(existing, { user: null, kind: 'admissions', period: 'month', value: Number(value) }));
      toast.success('Target saved');
      onSaved();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save the target'));
    }
  };
  return (
    <form onSubmit={save} style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 12, flexWrap: 'wrap' }}>
      <div><label htmlFor="adm-target" className="ui-label">Admissions per person per month</label><input id="adm-target" className="glass-input" type="number" min="1" required style={{ width: 160 }} value={value} onChange={(e) => setValue(e.target.value)} /></div>
      <button type="submit" className="btn-secondary">Save target</button>
    </form>
  );
};

const Person = ({ id, month }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    teamReportApi.person(id, month).then((d) => live && setData(d)).catch((err) => live && setError(apiErrorMessage(err, 'Could not load this counsellor')));
    return () => { live = false; };
  }, [id, month]);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  return (
    <section aria-label={`Report for ${data.name}`}>
      <h3>{data.name}</h3>
      <p>Open leads {data.open_leads}: {data.reached} reached on the phone, {data.not_reached} not yet. Overdue follow-ups: {data.followups_overdue}.</p>
      <Table label="Longest calls" head={['Longest calls', 'Details', 'Note', 'When']}>
        {data.longest_calls.length === 0 && <tr><td colSpan={4}>No calls with a talk time this month.</td></tr>}
        {data.longest_calls.map((c) => <tr key={c.id}><td>{c.lead_name}</td><td>{callLine(c)}</td><td>{c.note}</td><td>{new Date(c.timestamp).toLocaleString('en-IN')}</td></tr>)}
      </Table>
    </section>
  );
};

const Counsellors = () => {
  const { can } = useAuth();
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState(null);
  const load = useCallback(() => {
    teamReportApi.team(month).then((d) => { setData(d); setError(''); }).catch((err) => setError(apiErrorMessage(err, 'Could not load the team report')));
  }, [month]);
  useEffect(load, [load]);
  return (
    <>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ marginBottom: 12 }}><label htmlFor="report-month" className="ui-label">Month</label><input id="report-month" type="month" className="glass-input" value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} /></div>
        {can('targets.manage') && <Target onSaved={load} />}
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>
            {data.enquiries} enquiries · <strong>{data.admitted} admitted</strong>{data.admission_target ? ` of ${data.admission_target}` : ''} · {data.not_assigned} not assigned ·
            {' '}{data.calls} calls ({data.calls_out} out, {data.calls_in} in), {data.answered} answered, {talkTime(data.talk_seconds)} talking
          </p>
          <Table label="Leaderboard" head={['Counsellor', 'Open', 'Contacted', 'Calls', '% answered', 'Talk time', 'Admissions']}>
            {data.people.length === 0 && <tr><td colSpan={7}>No sales people yet.</td></tr>}
            {data.people.map((p) => (
              <tr key={p.id}>
                <td><button type="button" className="btn-secondary" aria-pressed={chosen === p.id} onClick={() => setChosen(chosen === p.id ? null : p.id)}>{p.name}</button></td>
                <td>{p.open_leads}</td><td>{p.contacted}</td><td>{p.calls}</td><td>{p.answered_percent}%</td><td>{talkTime(p.talk_seconds)}</td>
                <td>{p.admissions}{p.admission_target ? ` of ${p.admission_target}` : ''}</td>
              </tr>
            ))}
          </Table>
          {chosen && <Person key={`${chosen}-${month}`} id={chosen} month={month} />}
          <Table label="Open leads by stage" head={['Pipeline', 'Stage', 'Open leads']}>
            {data.stages.length === 0 && <tr><td colSpan={3}>No open leads.</td></tr>}
            {data.stages.map((s) => <tr key={`${s.pipeline}-${s.stage}`}><td>{s.pipeline}</td><td>{s.stage}</td><td>{s.count}</td></tr>)}
          </Table>
        </>
      )}
    </>
  );
};

export default Counsellors;
