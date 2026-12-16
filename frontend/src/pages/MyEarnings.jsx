import React, { useEffect, useState } from 'react';
import { Wallet } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { incentivesApi, money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';

const MyEarnings = () => {
  const [data, setData] = useState(null);

  useEffect(() => {
    incentivesApi.my().then(setData).catch((err) => toast.error(apiErrorMessage(err, 'Could not load your earnings')));
  }, []);

  if (!data) return <div className="page-container">Loading…</div>;
  return (
    <div className="page-container" style={{ maxWidth: 1000, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0 }}><Wallet size={22} aria-hidden="true" /> My earnings</h1>
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', marginBottom: 16 }}>
        <div className="glass-card" style={{ padding: 16 }}><div className="ui-label">Waiting to be paid</div><div style={{ fontSize: 26, fontWeight: 800 }}>{money(data.payable)}</div></div>
        <div className="glass-card" style={{ padding: 16 }}><div className="ui-label">Paid so far</div><div style={{ fontSize: 26, fontWeight: 800 }}>{money(data.paid)}</div></div>
        {data.waiting_for_allocation > 0 && (
          <div className="glass-card" style={{ padding: 16 }}><div className="ui-label">Waiting for Admin to decide</div><div style={{ fontSize: 26, fontWeight: 800 }}>{data.waiting_for_allocation}</div></div>
        )}
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Student</th><th>Your part</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              {data.entries.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', padding: 24 }}>Nothing yet. Earnings appear when a seat you worked on is converted.</td></tr>}
              {data.entries.map((e) => (
                <tr key={e.id}><td>{e.lead_name}</td><td>{e.role_label}</td><td>{money(e.amount)}</td><td>{e.status_label}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {data.receipts.length > 0 && (
        <p style={{ marginTop: 16, color: 'var(--text-secondary)' }}>
          Last payment: {money(data.receipts[0].total)} on {data.receipts[0].paid_on} (ref {data.receipts[0].reference})
        </p>
      )}
    </div>
  );
};

export default MyEarnings;
