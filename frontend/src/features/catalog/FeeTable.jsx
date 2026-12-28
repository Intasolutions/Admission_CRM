import React from 'react';
import { tableTotal } from './fees';

const rupees = (v) => `₹${Number(v).toLocaleString('en-IN')}`;


export default function FeeTable({ rows, onChange, periods, period }) {
  const word = period === 'semester' ? 'Semester' : 'Year';
  // Amounts past the last year stay visible so they can be cleared: they are never dropped without you seeing it
  const used = Math.max(0, ...rows.map((r) => r.amounts.reduce((last, v, i) => (Number(v) ? i + 1 : last), 0)));
  const columns = Array.from({ length: Math.max(periods, used) }, (_, i) => i);
  const set = (n, patch) => onChange(rows.map((r, i) => (i === n ? { ...r, ...patch } : r)));
  const setAmount = (n, col, value) => {
    const amounts = Array.from({ length: Math.max(columns.length, rows[n].amounts.length) }, (_, i) => rows[n].amounts[i] ?? '');
    amounts[col] = value;
    set(n, { amounts });
  };
  return (
    <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 8, padding: 10, marginBottom: 12, minWidth: 0 }}>
      <legend className="ui-label">Fee table</legend>
      {rows.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" aria-label="Fee table" style={{ minWidth: 260 + columns.length * 110 }}>
            <thead><tr><th>Fee item</th>{columns.map((c) => <th key={c}>{word} {c + 1}{c >= periods ? ' (too many)' : ''}</th>)}<th>Optional</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {rows.map((r, n) => (
                <tr key={n}>
                  <td><input className="glass-input" style={{ minWidth: 130 }} aria-label={`Fee item ${n + 1}`} value={r.name} onChange={(e) => set(n, { name: e.target.value })} /></td>
                  {columns.map((c) => (
                    <td key={c}><input className="glass-input" type="number" min="0" style={{ minWidth: 90 }} aria-label={`Item ${n + 1} ${word} ${c + 1}`}
                      value={r.amounts[c] ?? ''} onChange={(e) => setAmount(n, c, e.target.value)} /></td>
                  ))}
                  <td style={{ textAlign: 'center' }}><input type="checkbox" aria-label={`Item ${n + 1} is optional`} checked={r.optional} onChange={(e) => set(n, { optional: e.target.checked })} /></td>
                  <td><button type="button" className="btn-secondary" aria-label={`Remove fee item ${n + 1}`} onClick={() => onChange(rows.filter((_, i) => i !== n))}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
        <button type="button" className="btn-secondary" onClick={() => onChange([...rows, { name: '', amounts: [], optional: false }])}>Add fee item</button>
        {rows.length > 0 && <span>Course total: <strong>{rupees(tableTotal(rows, periods))}</strong> (optional items not included)</span>}
      </div>
    </fieldset>
  );
}
