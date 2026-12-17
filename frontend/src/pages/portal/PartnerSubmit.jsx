import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { partnerApi } from '../../api/partner';

const PartnerSubmit = () => {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [tenth, setTenth] = useState(null);
  const [twelfth, setTwelfth] = useState(null);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const problems = {};
    if (name.trim().length < 2) problems.name = 'Enter the student\'s name.';
    if (phone.replace(/\D/g, '').length < 10) problems.phone = 'Enter a valid phone number.';
    setErrors(problems);
    if (Object.keys(problems).length) return;
    const body = new FormData();
    body.append('name', name.trim());
    body.append('phone', phone.trim());
    if (tenth) body.append('certificate_10th', tenth);
    if (twelfth) body.append('certificate_12th', twelfth);
    setBusy(true);
    try {
      const res = await partnerApi.submit(body);
      toast.success(res.message || `Saved as Tier ${res.tier}`);
      navigate('/partner');
    } catch (err) {
      const data = err?.response?.data;
      if (data && typeof data === 'object') setErrors(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, [].concat(v).join(' ')])));
      else setErrors({ form: 'Could not save. Please try again.' });
    } finally { setBusy(false); }
  };

  const err = (k) => errors[k] && <span role="alert" style={{ color: '#b91c1c', fontSize: 13 }}>{errors[k]}</span>;
  return (
    <>
      <h1>Refer a student</h1>
      <p style={{ color: 'var(--text-secondary)' }}>Name and phone are enough (Tier 1). Add <strong>both</strong> the 10th and 12th certificates to make it Tier 2, which earns a higher commission.</p>
      <form onSubmit={submit} className="glass-card" style={{ padding: 20, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, maxWidth: 520 }} noValidate>
        <div><label htmlFor="p-name" className="ui-label">Student name *</label><input id="p-name" className="glass-input" value={name} onChange={(e) => setName(e.target.value)} />{err('name')}</div>
        <div><label htmlFor="p-phone" className="ui-label">Student phone *</label><input id="p-phone" type="tel" className="glass-input" value={phone} onChange={(e) => setPhone(e.target.value)} />{err('phone')}</div>
        <div><label htmlFor="p-10" className="ui-label">10th certificate (optional)</label><input id="p-10" style={{ maxWidth: '100%' }} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setTenth(e.target.files?.[0] || null)} />{err('certificate_10th')}</div>
        <div><label htmlFor="p-12" className="ui-label">12th certificate (optional)</label><input id="p-12" style={{ maxWidth: '100%' }} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setTwelfth(e.target.files?.[0] || null)} />{err('certificate_12th')}</div>
        {err('form')}{err('detail')}{err('non_field_errors')}
        <button className="btn-primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Submit referral'}</button>
      </form>
    </>
  );
};

export default PartnerSubmit;
