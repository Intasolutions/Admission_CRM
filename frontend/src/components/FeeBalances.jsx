import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';

// Admitted students who still owe part of their fee
const FeeBalances = () => {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('admissions/').then((r) => setRows(r.data)).catch((err) => setError(apiErrorMessage(err, 'Could not load the fee balances'))); }, []);
  return (
    <section style={{ marginTop: 24 }}>
      <h2 style={{ fontSize: 18 }}>Student fee balances</h2>
      {error && <p role="alert">{error}</p>}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 520 }} aria-label="Student fee balances">
            <thead><tr><th>Student</th><th>Admission</th><th>Course</th><th>Balance</th><th>Due</th></tr></thead>
            <tbody>
              {rows?.length === 0 && <tr><td colSpan={5}>Nothing is pending.</td></tr>}
              {(rows || []).map((a) => (
                <tr key={a.id}>
                  <td><Link to={`/leads/${a.lead_id}`}>{a.lead_name}</Link></td><td>{a.number}</td><td>{a.course}</td><td>₹{a.balance}</td>
                  <td>{a.balance_due_date || '—'}{a.overdue ? ' (overdue)' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

export default FeeBalances;
