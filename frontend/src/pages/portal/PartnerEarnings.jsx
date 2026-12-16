import React, { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { partnerApi } from '../../api/partner';
import { money } from '../../api/incentives';
import { apiErrorMessage } from '../../api/errors';

const PartnerEarnings = () => {
  const [data, setData] = useState(null);
  useEffect(() => { partnerApi.earnings().then(setData).catch((err) => toast.error(apiErrorMessage(err, 'Could not load your earnings'))); }, []);
  if (!data) return <p role="status">Loading…</p>;
  return (
    <>
      <h1>My earnings</h1>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: 16 }}>
        <div className="glass-card" style={{ padding: 16 }}><div className="ui-label">Waiting to be paid</div><div style={{ fontSize: 26, fontWeight: 800 }}>{money(data.payable)}</div></div>
        <div className="glass-card" style={{ padding: 16 }}><div className="ui-label">Paid so far</div><div style={{ fontSize: 26, fontWeight: 800 }}>{money(data.paid)}</div></div>
      </div>
      <h2 style={{ fontSize: 16 }}>Commission per student</h2>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden', marginBottom: 20 }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
        <table className="data-table" style={{ minWidth: 420 }}>
          <thead><tr><th>Student</th><th>Amount</th><th>Status</th></tr></thead>
          <tbody>
            {data.entries.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}>Nothing yet. Commission appears when a student you referred gets a seat.</td></tr>}
            {data.entries.map((e) => <tr key={e.id}><td>{e.student}</td><td>{money(e.amount)}</td><td>{e.status}</td></tr>)}
          </tbody>
        </table></div></div>
      <h2 style={{ fontSize: 16 }}>Payments received</h2>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
        <table className="data-table" style={{ minWidth: 420 }}>
          <thead><tr><th>Date</th><th>Amount</th><th>Reference</th></tr></thead>
          <tbody>
            {data.payments.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}>No payments yet.</td></tr>}
            {data.payments.map((p) => <tr key={p.id}><td>{p.paid_on}</td><td>{money(p.total)}</td><td>{p.reference}</td></tr>)}
          </tbody>
        </table></div></div>
    </>
  );
};

export default PartnerEarnings;
