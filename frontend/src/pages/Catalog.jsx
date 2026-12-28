import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { apiErrorMessage } from '../api/errors';
import Dialog from '../components/ui/Dialog';
import { pipelinesApi } from '../api/pipelines';

const STATUS = { draft: 'Draft (hidden)', active: 'Active (on website)', archived: 'Archived' };
const COLLEGE_BLANK = { name: '', city: '', state: '', country: 'India', description: '', accreditation: '', website: '', status: 'draft' };
const COURSE_BLANK = { name: '', college: '', duration: '', fee_total: '', eligibility: '', description: '', fee_structure: '', status: 'draft', pipeline_id: '',
  sales_pitch: '', class_mode: '', timings: '', registration_fee: '', career_outcomes: '', faqs: '', whatsapp_text: '', application_questions: '' };

const Field = ({ id, label, children }) => (
  <div style={{ marginBottom: 10 }}>
    <label htmlFor={id} className="ui-label">{label}</label>
    {children}
  </div>
);

const StatusSelect = ({ id, value, onChange }) => (
  <select id={id} className="glass-input" value={value} onChange={onChange}>
    {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
  </select>
);

const CollegeDialog = ({ college, onClose, onSaved }) => {
  const [form, setForm] = useState(college || COLLEGE_BLANK);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (college) await api.patch(`colleges/${college.id}/`, form); else await api.post('colleges/', form);
      toast.success(college ? 'College saved' : 'College added');
      onSaved();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the college')); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} title={college ? 'Edit college' : 'Add college'} maxWidth={560}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" form="college-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save college'}</button></>}>
      <form id="college-form" onSubmit={submit} noValidate>
        <Field id="col-name" label="College name *"><input id="col-name" className="glass-input" value={form.name} onChange={set('name')} data-autofocus="" /></Field>
        <Field id="col-city" label="City"><input id="col-city" className="glass-input" value={form.city} onChange={set('city')} /></Field>
        <Field id="col-state" label="State"><input id="col-state" className="glass-input" value={form.state} onChange={set('state')} /></Field>
        <Field id="col-accr" label="Accreditation"><input id="col-accr" className="glass-input" value={form.accreditation} onChange={set('accreditation')} /></Field>
        <Field id="col-web" label="College website"><input id="col-web" className="glass-input" value={form.website} onChange={set('website')} placeholder="https://" /></Field>
        <Field id="col-desc" label="Description"><textarea id="col-desc" className="glass-input" rows={3} value={form.description} onChange={set('description')} /></Field>
        <Field id="col-status" label="Show on the website?"><StatusSelect id="col-status" value={form.status} onChange={set('status')} /></Field>
      </form>
    </Dialog>
  );
};

const IntakeEditor = ({ courseId }) => {
  const [rows, setRows] = useState([]);
  const [label, setLabel] = useState('');
  const [start, setStart] = useState('');
  const load = useCallback(() => api.get('course-intakes/', { params: { course: courseId } }).then((r) => setRows(asList(r.data))), [courseId]);
  useEffect(() => { const t = setTimeout(() => load().catch(() => {}), 0); return () => clearTimeout(t); }, [load]);
  const add = async () => {
    if (!label.trim()) { toast.error('Enter the intake name, e.g. September 2026.'); return; }
    try { await api.post('course-intakes/', { course: courseId, label: label.trim(), start_date: start || null }); setLabel(''); setStart(''); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not add the intake')); }
  };
  return (
    <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 8, padding: 10, marginTop: 8 }}>
      <legend className="ui-label">Intakes</legend>
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
          <span style={{ flex: 1 }}>{r.label}{r.start_date ? ` (starts ${r.start_date})` : ''}</span>
          <button type="button" className="btn-secondary" aria-label={`Remove intake ${r.label}`} onClick={() => api.delete(`course-intakes/${r.id}/`).then(load)}>Remove</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="glass-input" style={{ flex: '2 1 160px' }} aria-label="Intake name" placeholder="September 2026" value={label} onChange={(e) => setLabel(e.target.value)} />
        <input className="glass-input" style={{ flex: '1 1 140px' }} type="date" aria-label="Intake start date" value={start} onChange={(e) => setStart(e.target.value)} />
        <button type="button" className="btn-secondary" onClick={add}>Add intake</button>
      </div>
    </fieldset>
  );
};

const BatchEditor = ({ courseId }) => {
  const [rows, setRows] = useState([]);
  const [form, setForm] = useState({ name: '', start_date: '', timing: '', mentor: '', capacity: '' });
  const load = useCallback(() => api.get('batches/', { params: { course: courseId } }).then((r) => setRows(asList(r.data))), [courseId]);
  useEffect(() => { const t = setTimeout(() => load().catch(() => {}), 0); return () => clearTimeout(t); }, [load]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const add = async () => {
    if (!form.name.trim()) { toast.error('Enter the batch name.'); return; }
    try {
      await api.post('batches/', { ...form, course: courseId, start_date: form.start_date || null, capacity: form.capacity || null });
      setForm({ name: '', start_date: '', timing: '', mentor: '', capacity: '' });
      load();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not add the batch')); }
  };
  const remove = (r) => api.delete(`batches/${r.id}/`).then(load).catch((err) => toast.error(apiErrorMessage(err, 'Could not remove the batch')));
  return (
    <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 8, padding: 10, marginTop: 8 }}>
      <legend className="ui-label">Batches</legend>
      {rows.map((r) => (
        <div key={r.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
          <span style={{ flex: 1 }}>{[r.name, r.start_date, r.timing, r.mentor].filter(Boolean).join(' · ')} ({r.student_count}{r.capacity ? ` of ${r.capacity}` : ''} students)</span>
          <button type="button" className="btn-secondary" aria-label={`Remove batch ${r.name}`} onClick={() => remove(r)}>Remove</button>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input className="glass-input" style={{ flex: '2 1 140px' }} aria-label="Batch name" placeholder="Morning batch" value={form.name} onChange={set('name')} />
        <input className="glass-input" style={{ flex: '1 1 130px' }} type="date" aria-label="Batch start date" value={form.start_date} onChange={set('start_date')} />
        <input className="glass-input" style={{ flex: '1 1 100px' }} aria-label="Batch timing" placeholder="Timing" value={form.timing} onChange={set('timing')} />
        <input className="glass-input" style={{ flex: '1 1 100px' }} aria-label="Batch mentor" placeholder="Mentor" value={form.mentor} onChange={set('mentor')} />
        <input className="glass-input" style={{ flex: '0 1 90px' }} type="number" min="1" aria-label="Batch capacity" placeholder="Seats" value={form.capacity} onChange={set('capacity')} />
        <button type="button" className="btn-secondary" onClick={add}>Add batch</button>
      </div>
    </fieldset>
  );
};

const CourseDialog = ({ course, colleges, onClose, onSaved }) => {
  const [form, setForm] = useState(course ? { ...COURSE_BLANK, ...course, college: course.college || '', fee_total: course.fee_total ?? '', registration_fee: course.registration_fee ?? '', pipeline_id: course.pipeline_id ?? '' } : COURSE_BLANK);
  const [saving, setSaving] = useState(false);
  const [pipelines, setPipelines] = useState([]);
  useEffect(() => { pipelinesApi.list().then((rows) => setPipelines(rows.filter((p) => p.is_active !== false))).catch(() => {}); }, []);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    const body = { name: form.name, college: form.college || null, duration: form.duration, fee_total: form.fee_total === '' ? null : form.fee_total,
      eligibility: form.eligibility, description: form.description, fee_structure: form.fee_structure, status: form.status,
      pipeline_id: form.pipeline_id === '' ? null : Number(form.pipeline_id),
      sales_pitch: form.sales_pitch, class_mode: form.class_mode, timings: form.timings, career_outcomes: form.career_outcomes, faqs: form.faqs,
      whatsapp_text: form.whatsapp_text, application_questions: form.application_questions, registration_fee: form.registration_fee === '' ? null : form.registration_fee };
    try {
      if (course) await api.patch(`courses/${course.id}/`, body); else await api.post('courses/', body);
      toast.success(course ? 'Course saved' : 'Course added');
      onSaved();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the course')); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} title={course ? 'Edit course' : 'Add course'} maxWidth={620}
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" form="course-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save course'}</button></>}>
      <form id="course-form" onSubmit={submit} noValidate>
        <Field id="crs-name" label="Course name *"><input id="crs-name" className="glass-input" value={form.name} onChange={set('name')} data-autofocus="" /></Field>
        <Field id="crs-college" label="College">
          <select id="crs-college" className="glass-input" value={form.college} onChange={set('college')}>
            <option value="">— none —</option>
            {colleges.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field id="crs-dur" label="Duration"><input id="crs-dur" className="glass-input" value={form.duration} onChange={set('duration')} placeholder="4 years" /></Field>
        <Field id="crs-fee" label="Total fee (₹)"><input id="crs-fee" className="glass-input" type="number" min="0" step="0.01" value={form.fee_total} onChange={set('fee_total')} /></Field>
        <Field id="crs-elig" label="Eligibility"><textarea id="crs-elig" className="glass-input" rows={2} value={form.eligibility} onChange={set('eligibility')} /></Field>
        <Field id="crs-struct" label="Fee structure"><textarea id="crs-struct" className="glass-input" rows={3} value={form.fee_structure} onChange={set('fee_structure')} /></Field>
        <Field id="crs-desc" label="Description"><textarea id="crs-desc" className="glass-input" rows={3} value={form.description} onChange={set('description')} /></Field>
        <Field id="crs-pipeline" label="Pipeline for enquiries about this course">
          <select id="crs-pipeline" className="glass-input" value={form.pipeline_id} onChange={set('pipeline_id')}>
            <option value="">Default pipeline</option>
            {pipelines.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <span className="rbac-muted" style={{ fontSize: 12 }}>New website enquiries for this course start in this pipeline and ask its website questions.</span>
        </Field>
        <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
          <legend style={{ fontWeight: 700, fontSize: 13 }}>Course guide for counsellors (not on the website)</legend>
          <Field id="crs-pitch" label="Pitch line"><input id="crs-pitch" className="glass-input" maxLength={500} value={form.sales_pitch} onChange={set('sales_pitch')} /></Field>
          <Field id="crs-mode" label="Class mode"><input id="crs-mode" className="glass-input" value={form.class_mode} onChange={set('class_mode')} placeholder="Classroom, online" /></Field>
          <Field id="crs-timings" label="Timings"><input id="crs-timings" className="glass-input" value={form.timings} onChange={set('timings')} /></Field>
          <Field id="crs-reg" label="Registration fee (₹)"><input id="crs-reg" className="glass-input" type="number" min="0" step="0.01" value={form.registration_fee} onChange={set('registration_fee')} /></Field>
          <Field id="crs-outcomes" label="Career outcomes (one per line)"><textarea id="crs-outcomes" className="glass-input" rows={3} value={form.career_outcomes} onChange={set('career_outcomes')} /></Field>
          <Field id="crs-faqs" label="Questions and answers (question on one line, answer below, blank line between)"><textarea id="crs-faqs" className="glass-input" rows={5} value={form.faqs} onChange={set('faqs')} /></Field>
          <Field id="crs-wa" label="Ready WhatsApp message (empty = written from the fields)"><textarea id="crs-wa" className="glass-input" rows={3} value={form.whatsapp_text} onChange={set('whatsapp_text')} /></Field>
          <Field id="crs-appq" label="Extra application form questions (one per line, * = must be answered)"><textarea id="crs-appq" className="glass-input" rows={3} value={form.application_questions} onChange={set('application_questions')} /></Field>
        </fieldset>
        <Field id="crs-status" label="Show on the website?"><StatusSelect id="crs-status" value={form.status} onChange={set('status')} /></Field>
        {course && <IntakeEditor courseId={course.id} />}
        {course && <BatchEditor courseId={course.id} />}
      </form>
    </Dialog>
  );
};

const BrochureForm = ({ colleges, courses, onSaved }) => {
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !target || !file) { toast.error('Enter a title, choose where it belongs, and choose a PDF.'); return; }
    const body = new FormData();
    body.append('title', title.trim());
    const [kind, id] = target.split(':');
    body.append(kind, id);
    body.append('file', file);
    setBusy(true);
    try { await api.post('brochures/', body); toast.success('Brochure uploaded'); setTitle(''); setTarget(''); setFile(null); e.target.reset(); onSaved(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not upload the brochure')); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="glass-card" style={{ padding: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
      <div style={{ flex: '1 1 200px' }}><label htmlFor="bro-title" className="ui-label">Title</label>
        <input id="bro-title" className="glass-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <div style={{ flex: '1 1 220px' }}><label htmlFor="bro-target" className="ui-label">Belongs to</label>
        <select id="bro-target" className="glass-input" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Choose…</option>
          <optgroup label="Colleges">{colleges.map((c) => <option key={`c${c.id}`} value={`college:${c.id}`}>{c.name}</option>)}</optgroup>
          <optgroup label="Courses">{courses.map((c) => <option key={`k${c.id}`} value={`course:${c.id}`}>{c.name}</option>)}</optgroup>
        </select></div>
      <div style={{ flex: '1 1 220px' }}><label htmlFor="bro-file" className="ui-label">PDF file</label>
        <input id="bro-file" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>
      <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload brochure'}</button>
    </form>
  );
};

const Catalog = () => {
  const navigate = useNavigate();
  const [tab, setTab] = useState('colleges');
  const [colleges, setColleges] = useState([]);
  const [courses, setCourses] = useState([]);
  const [brochures, setBrochures] = useState([]);
  const [editCollege, setEditCollege] = useState(undefined);
  const [editCourse, setEditCourse] = useState(undefined);

  const load = useCallback(async () => {
    try {
      const [a, b, c] = await Promise.all([api.get('colleges/'), api.get('courses/'), api.get('brochures/')]);
      setColleges(asList(a.data)); setCourses(asList(b.data)); setBrochures(asList(c.data));
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not load the catalog')); }
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  const archive = async (kind, row) => {
    try { await api.post(`${kind}/${row.id}/archive/`); toast.success(`${row.name} archived`); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not archive')); }
  };
  const remove = async (kind, row) => {
    try { await api.delete(`${kind}/${row.id}/`); toast.success('Deleted'); load(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not delete')); }
  };
  const tabBtn = (id, label) => (
    <button type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab(id)}>{label}</button>
  );
  const collegeName = (id) => colleges.find((c) => c.id === id)?.name || '—';

  return (
    <div className="page-container" style={{ maxWidth: 1100, margin: '0 auto' }}>
      <button type="button" className="btn-secondary" onClick={() => navigate('/settings')} style={{ marginBottom: 12 }}><ArrowLeft size={16} aria-hidden="true" /> Settings</button>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h1 style={{ margin: 0 }}>Colleges, Courses and Website</h1>
        <a href="/site" target="_blank" rel="noreferrer noopener" className="btn-secondary"><ExternalLink size={14} aria-hidden="true" /> View website</a>
      </div>
      <p style={{ color: 'var(--text-secondary)' }}>Only items marked <strong>Active</strong> appear on the website, immediately. Archive instead of deleting.</p>
      <div role="tablist" aria-label="Catalog" style={{ display: 'flex', gap: 8, margin: '12px 0' }}>
        {tabBtn('colleges', 'Colleges')}{tabBtn('courses', 'Courses')}{tabBtn('brochures', 'Brochures')}
      </div>

      {tab === 'colleges' && (
        <section aria-label="Colleges">
          <button type="button" className="btn-primary" onClick={() => setEditCollege(null)} style={{ marginBottom: 12 }}>Add college</button>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
            <table className="data-table" style={{ minWidth: 640 }}>
              <thead><tr><th>College</th><th>City</th><th>Courses</th><th>Status</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {colleges.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 20 }}>No colleges yet.</td></tr>}
                {colleges.map((c) => (
                  <tr key={c.id}><td>{c.name}</td><td>{c.city || '—'}</td><td>{c.course_count}</td><td>{STATUS[c.status]}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn-secondary" aria-label={`Edit ${c.name}`} onClick={() => setEditCollege(c)}>Edit</button>{' '}
                      {c.status !== 'archived' && <button type="button" className="btn-secondary" aria-label={`Archive ${c.name}`} onClick={() => archive('colleges', c)}>Archive</button>}{' '}
                      {c.course_count === 0 && <button type="button" className="btn-secondary" aria-label={`Delete ${c.name}`} onClick={() => remove('colleges', c)}>Delete</button>}
                    </td></tr>
                ))}
              </tbody>
            </table></div></div>
        </section>
      )}

      {tab === 'courses' && (
        <section aria-label="Courses">
          <button type="button" className="btn-primary" onClick={() => setEditCourse(null)} style={{ marginBottom: 12 }}>Add course</button>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
            <table className="data-table" style={{ minWidth: 700 }}>
              <thead><tr><th>Course</th><th>College</th><th>Fee</th><th>Status</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {courses.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 20 }}>No courses yet.</td></tr>}
                {courses.map((c) => (
                  <tr key={c.id}><td>{c.name}</td><td>{c.college ? collegeName(c.college) : '—'}</td><td>{c.fee_total ? `₹${Number(c.fee_total).toLocaleString('en-IN')}` : '—'}</td><td>{STATUS[c.status]}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn-secondary" aria-label={`Edit ${c.name}`} onClick={() => setEditCourse(c)}>Edit</button>{' '}
                      {c.status !== 'archived' && <button type="button" className="btn-secondary" aria-label={`Archive ${c.name}`} onClick={() => archive('courses', c)}>Archive</button>}
                    </td></tr>
                ))}
              </tbody>
            </table></div></div>
        </section>
      )}

      {tab === 'brochures' && (
        <section aria-label="Brochures">
          <BrochureForm colleges={colleges} courses={courses} onSaved={load} />
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
            <table className="data-table" style={{ minWidth: 560 }}>
              <thead><tr><th>Title</th><th>Belongs to</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {brochures.length === 0 && <tr><td colSpan={3} style={{ textAlign: 'center', padding: 20 }}>No brochures yet.</td></tr>}
                {brochures.map((b) => (
                  <tr key={b.id}><td><a href={b.file_url} target="_blank" rel="noreferrer noopener">{b.title}</a></td><td>{b.course_name || b.college_name}</td>
                    <td style={{ textAlign: 'right' }}><button type="button" className="btn-secondary" aria-label={`Delete brochure ${b.title}`} onClick={() => remove('brochures', b)}>Delete</button></td></tr>
                ))}
              </tbody>
            </table></div></div>
        </section>
      )}

      {editCollege !== undefined && <CollegeDialog college={editCollege} onClose={() => setEditCollege(undefined)} onSaved={() => { setEditCollege(undefined); load(); }} />}
      {editCourse !== undefined && <CourseDialog course={editCourse} colleges={colleges} onClose={() => setEditCourse(undefined)} onSaved={() => { setEditCourse(undefined); load(); }} />}
    </div>
  );
};

export default Catalog;
