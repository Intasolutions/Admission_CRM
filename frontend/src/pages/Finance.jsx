import React, { useCallback, useEffect, useState } from 'react';
import { Landmark } from 'lucide-react';
import { toast } from 'react-hot-toast';
import { incentivesApi, money } from '../api/incentives';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';
import Dialog from '../components/ui/Dialog';
import FeeBalances from '../components/FeeBalances';

const today = () => new Date().toISOString().slice(0, 10);

const SettleDialog = ({ person, onClose, onDone }) => {
  const [reference, setReference] = useState('');
  const [paidOn, setPaidOn] = useState(today());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!reference.trim()) { toast.error('Enter the payment reference.'); return; }
    setSaving(true);
    try {
      await incentivesApi.settle({ user: person.user, reference: reference.trim(), paid_on: paidOn, notes });
      toast.success(`${person.username} marked as paid`);
      onDone();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not settle'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Pay ${person.username}`}
      maxWidth={460}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="settle-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : `Mark ${money(person.total)} as paid`}</button>
        </>
      )}
    >
      <form id="settle-form" onSubmit={submit} noValidate>
        <p className="ui-dialog-message">
          Only do this after the money has been sent. Their balance goes to ₹0.00 and a permanent record is written that nobody can change.
        </p>
        <label htmlFor="settle-ref" className="ui-label">Payment reference *</label>
        <input id="settle-ref" className="glass-input" value={reference} onChange={(e) => setReference(e.target.value)} data-autofocus="" />
        <label htmlFor="settle-date" className="ui-label" style={{ marginTop: 12 }}>Paid on</label>
        <input id="settle-date" type="date" className="glass-input" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
        <label htmlFor="settle-notes" className="ui-label" style={{ marginTop: 12 }}>Notes</label>
        <input id="settle-notes" className="glass-input" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </form>
    </Dialog>
  );
};

const Finance = () => {
  const { can } = useAuth();
  const canSettle = can('finance.settle');
  const canLedger = can('finance.view_ledger');
  const [pending, setPending] = useState(null);
  const [ledger, setLedger] = useState([]);
  const [paying, setPaying] = useState(null);

  const load = useCallback(() => {
    incentivesApi.pending().then(setPending).catch((err) => toast.error(apiErrorMessage(err, 'Could not load balances')));
    if (canLedger) incentivesApi.ledger().then(setLedger).catch(() => {});
  }, [canLedger]);

  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="page-container" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0 }}><Landmark size={22} aria-hidden="true" /> Finance</h1>

      <h2 style={{ fontSize: 16 }}>Waiting to be paid</h2>
      {pending?.blocked_awaiting_allocation > 0 && (
        <p role="status" style={{ color: 'var(--text-secondary)' }}>
          {pending.blocked_awaiting_allocation} share(s) cannot be paid yet because Admin has not chosen who earns them.
        </p>
      )}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden', marginBottom: 24 }}>
        <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Person</th><th>Role</th><th>Seats</th><th>Balance</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {pending && pending.people.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24 }}>Nobody is waiting to be paid.</td></tr>}
              {pending?.people.map((p) => (
                <tr key={p.user}>
                  <td>{p.username}</td><td>{p.role}</td><td>{p.entries}</td><td><strong>{money(p.total)}</strong></td>
                  <td style={{ textAlign: 'right' }}>
                    {canSettle && <button type="button" className="btn-primary" onClick={() => setPaying(p)}>Settle / Mark paid</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {canLedger && (
        <>
          <h2 style={{ fontSize: 16 }}>Payment history (permanent record)</h2>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
              <table className="data-table" style={{ minWidth: 640 }}>
                <thead><tr><th>Date</th><th>Paid to</th><th>Reference</th><th>Seats</th><th>Total</th><th>By</th><th aria-label="Statement" /></tr></thead>
                <tbody>
                  {ledger.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 24 }}>No payments yet.</td></tr>}
                  {ledger.map((s) => (
                    <tr key={s.id}>
                      <td>{s.paid_on}</td><td>{s.beneficiary_name}</td><td>{s.reference}</td><td>{s.lines.length}</td>
                      <td>{money(s.total)}</td><td>{s.finance_user}</td>
                      <td><button type="button" className="btn-secondary" onClick={() => incentivesApi.openStatement(s.id).catch((err) => toast.error(apiErrorMessage(err, 'Could not open the statement')))}>Statement</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <FeeBalances />

      {paying && <SettleDialog person={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); load(); }} />}
    </div>
  );
};

export default Finance;
