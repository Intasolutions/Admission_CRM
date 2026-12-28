import React, { useState } from 'react';
import { toast } from 'react-hot-toast';
import api from '../../api/client';
import { apiErrorMessage } from '../../api/errors';

const BLANK = { name: '', short_name: '', state: '', website: '' };

export default function Universities({ rows, onChanged }) {
  const [form, setForm] = useState(BLANK);
  const [editing, setEditing] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const reset = () => { setForm(BLANK); setEditing(null); };
  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) { toast.error('Enter the university name.'); return; }
    try {
      if (editing) await api.patch(`universities/${editing}/`, form); else await api.post('universities/', form);
      toast.success(editing ? 'University saved' : 'University added');
      reset();
      onChanged();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save the university')); }
  };
  const remove = async (row) => {
    try { await api.delete(`universities/${row.id}/`); toast.success('Deleted'); onChanged(); }
    catch (err) { toast.error(apiErrorMessage(err, 'Could not delete')); }
  };
  const field = (key, label, flex) => (
    <div style={{ flex }}><label htmlFor={`uni-${key}`} className="ui-label">{label}</label>
      <input id={`uni-${key}`} className="glass-input" value={form[key]} onChange={set(key)} /></div>
  );
  return (
    <section aria-label="Universities">
      <form onSubmit={submit} noValidate className="glass-card" style={{ padding: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}>
        {field('name', 'University name *', '2 1 220px')}
        {field('short_name', 'Short name', '1 1 110px')}
        {field('state', 'State', '1 1 130px')}
        {field('website', 'University website', '1 1 180px')}
        <button type="submit" className="btn-primary">{editing ? 'Save university' : 'Add university'}</button>
        {editing && <button type="button" className="btn-secondary" onClick={reset}>Cancel</button>}
      </form>
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}><div className="table-container" style={{ border: 'none', boxShadow: 'none' }}>
        <table className="data-table" style={{ minWidth: 560 }}>
          <thead><tr><th>University</th><th>State</th><th>Courses</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={4} style={{ textAlign: 'center', padding: 20 }}>No universities yet.</td></tr>}
            {rows.map((u) => (
              <tr key={u.id}><td>{u.name}{u.short_name ? ` (${u.short_name})` : ''}</td><td>{u.state || '—'}</td><td>{u.course_count}</td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <button type="button" className="btn-secondary" aria-label={`Edit ${u.name}`} onClick={() => { setEditing(u.id); setForm({ name: u.name, short_name: u.short_name, state: u.state, website: u.website }); }}>Edit</button>{' '}
                  {u.course_count === 0 && <button type="button" className="btn-secondary" aria-label={`Delete ${u.name}`} onClick={() => remove(u)}>Delete</button>}
                </td></tr>
            ))}
          </tbody>
        </table></div></div>
    </section>
  );
}
