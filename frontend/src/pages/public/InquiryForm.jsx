import React, { useState } from 'react';
import { publicApi } from '../../api/public';

// One extra question the course's pipeline asks on the website (set up in Settings > Pipelines > Fields).
const Question = ({ q, value, onChange, error }) => {
  const id = `q-${q.id}`;
  const common = { id, 'aria-invalid': Boolean(error) };
  let control;
  if (q.type === 'dropdown') {
    control = (
      <select {...common} value={value || ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {(q.options || []).map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (q.type === 'checkbox') {
    control = (
      <input {...common} type="checkbox" checked={value === 'true'} onChange={(e) => onChange(e.target.checked ? 'true' : 'false')} />
    );
  } else if (q.type === 'textarea') {
    control = <textarea {...common} rows={3} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  } else {
    const type = { number: 'number', currency: 'number', date: 'date', email: 'email', phone: 'tel' }[q.type] || 'text';
    control = <input {...common} type={type} value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <>
      <label htmlFor={id}>{q.label}{q.required ? ' *' : ' (optional)'}{control}</label>
      {q.help_text && <span className="site-hint">{q.help_text}</span>}
      {error && <span className="site-error" role="alert">{error}</span>}
    </>
  );
};

// "Ask about this course": creates a lead for our counselors. The hidden `website` box catches bots.
// `questions` are the extra questions of the course's pipeline (from the course page); none = the usual short form.
const InquiryForm = ({ courseSlug = '', collegeSlug = '', questions = [] }) => {
  const [form, setForm] = useState({ name: '', phone: '', email: '', message: '', website: '' });
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setAnswer = (id) => (v) => setAnswers((a) => ({ ...a, [id]: v }));

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    const problems = {};
    if (form.name.trim().length < 2) problems.name = 'Please enter your name.';
    if (form.phone.replace(/\D/g, '').length < 10) problems.phone = 'Please enter a valid phone number.';
    const answerProblems = {};
    questions.forEach((q) => {
      const v = answers[q.id];
      const empty = q.type === 'checkbox' ? v !== 'true' : !String(v ?? '').trim();
      if (q.required && empty) answerProblems[q.id] = `${q.label} is required.`;
    });
    if (Object.keys(answerProblems).length) problems.answers = answerProblems;
    if (Object.keys(problems).length) { setErrors(problems); return; }
    setBusy(true);
    try {
      const body = { ...form, course: courseSlug, college: collegeSlug };
      if (questions.length) body.answers = answers;
      const res = await publicApi.inquire(body);
      setDone(res.message);
    } catch (err) {
      const data = err?.response?.data;
      if (err?.response?.status === 429) setErrors({ form: 'Too many requests. Please try again in a minute.' });
      else if (data && typeof data === 'object') {
        const { answers: answerErrors, ...rest } = data;
        const flat = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, [].concat(v).join(' ')]));
        if (answerErrors && typeof answerErrors === 'object') flat.answers = answerErrors;
        else if (answerErrors) flat.form = [].concat(answerErrors).join(' ');
        setErrors(flat);
      } else setErrors({ form: 'Something went wrong. Please try again.' });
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
      {questions.map((q) => (
        <Question key={q.id} q={q} value={answers[q.id]} onChange={setAnswer(q.id)} error={errors.answers?.[q.id]} />
      ))}
      <label>Your question (optional)<textarea rows={3} value={form.message} onChange={set('message')} /></label>
      {errors.form && <span className="site-error" role="alert">{errors.form}</span>}
      <button className="site-btn" type="submit" disabled={busy}>{busy ? 'Sending…' : 'Request a call back'}</button>
    </form>
  );
};

export default InquiryForm;
