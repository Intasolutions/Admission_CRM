// The Photos, Brochure and Courses tabs of the college form.
import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import api from '../../api/client';
import { asList } from '../../api/lists';
import { apiErrorMessage } from '../../api/errors';

const KINDS = [
  { kind: 'logo', title: 'Logo', hint: 'Square, about 500 × 500' },
  { kind: 'cover', title: 'Cover photo', hint: 'Wide, about 1600 × 900' },
  { kind: 'gallery', title: 'Photo gallery', hint: 'Up to 12, about 1200 × 900' },
];

export function CollegePhotos({ collegeId }) {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get('college-images/', { params: { college: collegeId } }).then((r) => setRows(asList(r.data))), [collegeId]);
  useEffect(() => { const t = setTimeout(() => load().catch(() => {}), 0); return () => clearTimeout(t); }, [load]);
  const upload = async (kind, input) => {
    const files = Array.from(input.files || []);
    setBusy(true);
    try {
      for (const file of files) {
        const body = new FormData();
        body.append('college', collegeId);
        body.append('kind', kind);
        body.append('image', file);
        await api.post('college-images/', body, { timeout: 90000 });
      }
      if (files.length) toast.success(files.length > 1 ? 'Photos uploaded' : 'Photo uploaded');
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not upload the picture')); }
    input.value = '';
    setBusy(false);
    load().catch(() => {});
  };
  const remove = (row) => api.delete(`college-images/${row.id}/`).then(load).catch((err) => toast.error(apiErrorMessage(err, 'Could not remove the picture')));
  const caption = (row, value) => {
    if (value === row.caption) return;
    api.patch(`college-images/${row.id}/`, { caption: value }).then(load).catch((err) => toast.error(apiErrorMessage(err, 'Could not save the caption')));
  };
  return (
    <div>
      <p className="rbac-muted" style={{ fontSize: 12 }}>JPG, PNG or WebP, up to 5 MB each. These are public: use only pictures the college allows.</p>
      {KINDS.map(({ kind, title, hint }) => (
        <fieldset key={kind} style={{ border: '1px solid var(--border-color)', borderRadius: 8, padding: 10, marginBottom: 10 }}>
          <legend className="ui-label">{title}</legend>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
            {rows.filter((r) => r.kind === kind).map((r, i) => (
              <div key={r.id} style={{ width: 130 }}>
                <img src={r.url} alt={r.caption || `${title} ${i + 1}`} style={{ width: '100%', height: 90, objectFit: kind === 'logo' ? 'contain' : 'cover', borderRadius: 6 }} />
                {kind === 'gallery' && <input className="glass-input" aria-label={`Caption of photo ${i + 1}`} placeholder="Caption" maxLength={150} defaultValue={r.caption} onBlur={(e) => caption(r, e.target.value)} />}
                <button type="button" className="btn-secondary" aria-label={`Remove ${title.toLowerCase()} ${i + 1}`} onClick={() => remove(r)}>Remove</button>
              </div>
            ))}
          </div>
          <label className="rbac-muted" style={{ fontSize: 12 }}>{hint}<br />
            <input type="file" accept="image/jpeg,image/png,image/webp" aria-label={`Upload ${title.toLowerCase()}`} multiple={kind === 'gallery'} disabled={busy} onChange={(e) => upload(kind, e.target)} />
          </label>
        </fieldset>
      ))}
      {busy && <p role="status">Uploading…</p>}
    </div>
  );
}

export function CollegeBrochures({ college, brochures, onChanged }) {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const mine = brochures.filter((b) => b.college === college.id && !b.course);
  const upload = async () => {
    if (!title.trim() || !file) { toast.error('Enter a title and choose a PDF.'); return; }
    const body = new FormData();
    body.append('title', title.trim());
    body.append('college', college.id);
    body.append('file', file);
    setBusy(true);
    try { await api.post('brochures/', body, { timeout: 90000 }); toast.success('Brochure uploaded'); setTitle(''); setFile(null); onChanged(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not upload the brochure')); }
    setBusy(false);
  };
  const remove = (b) => api.delete(`brochures/${b.id}/`).then(onChanged).catch((err) => toast.error(apiErrorMessage(err, 'Could not delete')));
  return (
    <div>
      {mine.length === 0 && <p>No brochure yet.</p>}
      {mine.map((b) => (
        <div key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span style={{ flex: 1 }}>{b.title}</span>
          <button type="button" className="btn-secondary" aria-label={`Delete brochure ${b.title}`} onClick={() => remove(b)}>Delete</button>
        </div>
      ))}
      <label className="ui-label" htmlFor="col-bro-title">Brochure title</label>
      <input id="col-bro-title" className="glass-input" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label className="ui-label" htmlFor="col-bro-file">PDF file</label>
      {/* the key clears the chosen file after an upload */}
      <input id="col-bro-file" key={mine.length} type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] || null)} />
      <div style={{ marginTop: 8 }}><button type="button" className="btn-primary" disabled={busy} onClick={upload}>{busy ? 'Uploading…' : 'Upload brochure'}</button></div>
    </div>
  );
}

export function CollegeCourses({ college, courses, onAdd, onEdit }) {
  const mine = courses.filter((c) => c.college === college.id);
  return (
    <div>
      {mine.length === 0 && <p>No courses yet.</p>}
      {mine.map((c) => (
        <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
          <span style={{ flex: 1 }}>{[c.name, c.university_name, c.duration, c.fee_total && `₹${Number(c.fee_total).toLocaleString('en-IN')}`].filter(Boolean).join(' · ')}</span>
          <button type="button" className="btn-secondary" aria-label={`Open course ${c.name}`} onClick={() => onEdit(c)}>Edit</button>
        </div>
      ))}
      <button type="button" className="btn-primary" onClick={onAdd}>Add a course to this college</button>
    </div>
  );
}
