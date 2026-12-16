import React, { useState } from 'react';
import { publicApi } from '../../api/public';

// "Ask about this course": creates a lead for our counselors. The hidden `website` box catches bots.
const InquiryForm = ({ courseSlug = '', collegeSlug = '' }) => {
  const [form, setForm] = useState({ name: '', phone: '', email: '', message: '', website: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    const problems = {};
    if (form.name.trim().length < 2) problems.name = 'Please enter your name.';
    if (form.phone.replace(/\D/g, '').length < 10) problems.phone = 'Please enter a valid phone number.';
    if (Object.keys(problems).length) { setErrors(problems); return; }
    setBusy(true);
    try {
      const res = await publicApi.inquire({ ...form, course: courseSlug, college: collegeSlug });
      setDone(res.message);
    } catch (err) {
      const data = err?.response?.data;
      if (err?.response?.status === 429) setErrors({ form: 'Too many requests. Please try again in a minute.' });
      else if (data && typeof data === 'object') setErrors(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, [].concat(v).join(' ')])));
      else setErrors({ form: 'Something went wrong. Please try again.' });
    } finally { setBusy(false); }
  };

  if (done) return <div className="site-ok" role="status">{done}</div>;
  return (
    <form className="site-form" onSubmit={submit} noValidate aria-label="Inquiry form">
      <div className="site-hp" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={set('website')} /></label></div>
      <label>Your name *<input value={form.name} onChange={set('name')} autoComplete="name" aria-invalid={Boolean(errors.name)} /></label>
      {errors.name && <span className="site-error" role="alert">{errors.name}</span>}
      <label>Phone number *<input type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" aria-invalid={Boolean(errors.phone)} /></label>
      {errors.phone && <span className="site-error" role="alert">{errors.phone}</span>}
      <label>Email (optional)<input type="email" value={form.email} onChange={set('email')} autoComplete="email" /></label>
      {errors.email && <span className="site-error" role="alert">{errors.email}</span>}
      <label>Your question (optional)<textarea rows={3} value={form.message} onChange={set('message')} /></label>
      {errors.form && <span className="site-error" role="alert">{errors.form}</span>}
      <button className="site-btn" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Request a call back'}</button>
    </form>
  );
};

export default InquiryForm;
