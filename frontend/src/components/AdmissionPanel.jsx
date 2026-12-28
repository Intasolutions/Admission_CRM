import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { openReceipt, PAYMENT_MODES } from '../api/fees';
import { promptDialog } from './ui/confirm';

const heading = { fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', fontWeight: 700, margin: '0 0 12px' };
const Field = ({ id, label, children }) => <div style={{ marginBottom: 8 }}><label htmlFor={id} className="ui-label">{label}</label>{children}</div>;
const PAY_BLANK = { amount: '', mode: 'cash', reference: '' };

const PaymentFields = ({ value, onChange }) => (
  <>
    <Field id="pay-amount" label="Amount received (₹)"><input id="pay-amount" className="glass-input" type="number" min="0" step="0.01" value={value.amount} onChange={(e) => onChange({ ...value, amount: e.target.value })} /></Field>
    <Field id="pay-mode" label="Paid by">
      <select id="pay-mode" className="glass-input" value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value })}>
        {PAYMENT_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
    <Field id="pay-ref" label="Transaction number (optional)"><input id="pay-ref" className="glass-input" value={value.reference} onChange={(e) => onChange({ ...value, reference: e.target.value })} /></Field>
  </>
);

// Admit the student (batch, fee, first payment), or show the admission and its receipts
const AdmissionPanel = ({ leadId }) => {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ batch: '', agreed_fee: '', discount_reason: '', balance_due_date: '', academic_note: '' });
  const [payment, setPayment] = useState(PAY_BLANK);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { api.get(`leads/${leadId}/admission/`).then((r) => setData(r.data)).catch(() => setData(null)); }, [leadId]);
  useEffect(load, [load]);
  if (!data) return null;
  const { admission } = data;
  if (!admission && !data.can_admit) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const run = async (request, done) => {
    setBusy(true);
    try {
      await request();
      toast.success(done);
      setPayment(PAY_BLANK);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save'));
    } finally {
      setBusy(false);
    }
  };
  const admit = (e) => {
    e.preventDefault();
    run(() => api.post(`leads/${leadId}/admission/`, { ...form, batch: form.batch || null, payment: payment.amount ? payment : null }), 'Student admitted');
  };
  const pay = (e) => {
    e.preventDefault();
    run(() => api.post(`admissions/${admission.id}/payments/`, payment), 'Payment saved');
  };
  const cancel = async (p) => {
    const reason = await promptDialog({ title: `Cancel ${p.receipt_number}?`, label: 'Why is this payment wrong?', required: true });
    if (reason) run(() => api.post(`payments/${p.id}/cancel/`, { reason }), 'Payment cancelled');
  };

  return (
    <div className="glass-card" style={{ padding: 24 }}>
      <h3 style={heading}>Admission and fees</h3>
      {admission ? (
        <>
          <p style={{ fontSize: 13 }}><strong>{admission.number}</strong> · {admission.course}{admission.batch ? ` · ${admission.batch}` : ''}<br />
            Agreed ₹{admission.agreed_fee} · paid ₹{admission.paid} · <strong>balance ₹{admission.balance}</strong>{admission.balance_due_date ? ` (due ${admission.balance_due_date})` : ''}</p>
          <ul style={{ paddingLeft: 18, fontSize: 13 }}>
            {admission.payments.map((p) => (
              <li key={p.id} style={p.cancelled ? { textDecoration: 'line-through' } : undefined}>
                {p.paid_on} · ₹{p.amount} · {p.mode}{' '}
                <button type="button" className="btn-secondary" onClick={() => openReceipt(p.id).catch((err) => toast.error(apiErrorMessage(err, 'Could not open the receipt')))}>Receipt {p.receipt_number}</button>
                {data.can_collect && !p.cancelled && <button type="button" className="btn-secondary" onClick={() => cancel(p)}>Cancel</button>}
              </li>
            ))}
          </ul>
          {data.can_collect && Number(admission.balance) > 0 && (
            <form onSubmit={pay}><PaymentFields value={payment} onChange={setPayment} /><button type="submit" className="btn-primary" disabled={busy || !payment.amount}>Record payment</button></form>
          )}
        </>
      ) : !data.course ? (
        <p style={{ fontSize: 13 }}>Choose the course on the lead to admit this student.</p>
      ) : !open ? (
        <button type="button" className="btn-secondary" onClick={() => setOpen(true)}>Admit student</button>
      ) : (
        <form onSubmit={admit}>
          <p style={{ fontSize: 13 }}>{data.course}{data.standard_fee ? ` · course fee ₹${data.standard_fee}` : ''}</p>
          <Field id="adm-batch" label="Batch">
            <select id="adm-batch" className="glass-input" value={form.batch} onChange={set('batch')}>
              <option value="">Decide later</option>
              {data.batches.map((b) => <option key={b.id} value={b.id}>{b.name}{b.start_date ? ` (${b.start_date})` : ''}</option>)}
            </select>
          </Field>
          {(data.can_discount || !data.standard_fee) && (
            <Field id="adm-fee" label="Agreed fee (empty = the course fee)"><input id="adm-fee" className="glass-input" type="number" min="0" step="0.01" value={form.agreed_fee} onChange={set('agreed_fee')} /></Field>
          )}
          {data.can_discount && form.agreed_fee !== '' && (
            <Field id="adm-why" label="Why is the fee different?"><input id="adm-why" className="glass-input" value={form.discount_reason} onChange={set('discount_reason')} /></Field>
          )}
          <Field id="adm-due" label="Balance due date (optional)"><input id="adm-due" className="glass-input" type="date" value={form.balance_due_date} onChange={set('balance_due_date')} /></Field>
          <Field id="adm-note" label="Note for the academic team"><input id="adm-note" className="glass-input" required value={form.academic_note} onChange={set('academic_note')} /></Field>
          <PaymentFields value={payment} onChange={setPayment} />
          <button type="submit" className="btn-primary" disabled={busy}>Admit</button>
        </form>
      )}
    </div>
  );
};

export default AdmissionPanel;
