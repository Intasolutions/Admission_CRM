import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { partnerApi } from '../../api/partner';
import { money } from '../../api/incentives';
import { apiErrorMessage } from '../../api/errors';

const STEPS = ['In Sales Counseling', 'Under Paperwork', 'Seat Converted'];
const fmt = (v) => new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const Tracker = ({ status }) => {
  const at = STEPS.indexOf(status);
  return (
    <div role="img" aria-label={`Progress: ${status}`} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      {at === -1
        ? <span style={{ fontWeight: 700 }}>{status}</span>
        : STEPS.map((s, i) => (
          <span key={s} style={{ fontSize: 12, padding: '3px 8px', borderRadius: 999, background: i <= at ? '#2563eb' : '#e2e8f0', color: i <= at ? '#fff' : '#475569', fontWeight: i === at ? 800 : 500 }}>{s}</span>
        ))}
    </div>
  );
};

const AddCertificates = ({ lead, onDone }) => {
  const [tenth, setTenth] = useState(null);
  const [twelfth, setTwelfth] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const body = new FormData();
    if (tenth) body.append('certificate_10th', tenth);
    if (twelfth) body.append('certificate_12th', twelfth);
    if (!tenth && !twelfth) { toast.error('Choose a certificate first.'); return; }
    setBusy(true);
    try { await partnerApi.addCertificates(lead.id, body); toast.success('Certificates saved'); onDone(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not upload')); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 8 }}>
      {!lead.certificates.tenth && <label style={{ maxWidth: '100%', minWidth: 0 }}>10th certificate<br /><input style={{ maxWidth: '100%' }} type="file" aria-label={`10th certificate for ${lead.name}`} accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setTenth(e.target.files?.[0] || null)} /></label>}
      {!lead.certificates.twelfth && <label style={{ maxWidth: '100%', minWidth: 0 }}>12th certificate<br /><input style={{ maxWidth: '100%' }} type="file" aria-label={`12th certificate for ${lead.name}`} accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setTwelfth(e.target.files?.[0] || null)} /></label>}
      <button type="submit" className="btn-secondary" disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button>
    </form>
  );
};

const PartnerLeads = () => {
  const [leads, setLeads] = useState(null);
  const [earnings, setEarnings] = useState(null);
  useEffect(() => { partnerApi.earnings().then(setEarnings).catch(() => {}); }, []);
  const load = useCallback(() => partnerApi.leads().then(setLeads).catch((err) => toast.error(apiErrorMessage(err, 'Could not load your referrals'))), []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>My referrals</h1>
        <Link to="/partner/submit" className="btn-primary">Refer a student</Link>
      </div>
      <p style={{ color: 'var(--text-secondary)' }}>Students you referred and where they are now. A student disappears from this list after your commission has been paid.</p>
      {leads && (
        <div role="group" aria-label="Summary" style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', margin: '12px 0' }}>
          <div className="glass-card" style={{ padding: 14 }}><div className="ui-label">Active referrals</div><strong style={{ fontSize: 24 }}>{leads.length}</strong></div>
          <div className="glass-card" style={{ padding: 14 }}><div className="ui-label">Seats converted</div><strong style={{ fontSize: 24 }}>{leads.filter((l) => l.status === 'Seat Converted').length}</strong></div>
          <div className="glass-card" style={{ padding: 14 }}><div className="ui-label">Need certificates (Tier 1)</div><strong style={{ fontSize: 24 }}>{leads.filter((l) => l.tier === 1).length}</strong></div>
          {earnings && <Link to="/partner/earnings" className="glass-card" style={{ padding: 14, textDecoration: 'none', color: 'inherit' }}><div className="ui-label">Commission waiting</div><strong style={{ fontSize: 24 }}>{money(earnings.payable)}</strong></Link>}
        </div>
      )}
      {leads && leads.length === 0 && <div className="glass-card" style={{ padding: 20 }}>You have no active referrals. Use “Refer a student” to add one.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12 }}>
        {(leads || []).map((l) => (
          <article key={l.id} className="glass-card" style={{ padding: 16 }} aria-label={`Referral ${l.name}`}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <strong>{l.name}</strong>
              <span style={{ fontSize: 13 }}>Tier {l.tier} · {fmt(l.submitted_at)}</span>
            </div>
            <div style={{ color: 'var(--text-secondary)', fontSize: 13, margin: '4px 0 8px' }}>{l.phone}</div>
            <Tracker status={l.status} />
            {l.tier === 1 && <AddCertificates lead={l} onDone={load} />}
          </article>
        ))}
      </div>
    </>
  );
};

export default PartnerLeads;
