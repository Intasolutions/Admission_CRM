import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { apiErrorMessage } from '../api/errors';
import { callListsApi } from '../api/manager';
import { confirmDialog } from '../components/ui/confirm';
import { useAuth } from '../context/AuthContext';

const PICKS = [
  ['never_called', 'Never called'], ['overdue', 'Follow-up overdue'], ['no_followup', 'No follow-up set'],
  ['unassigned', 'Unassigned (shared queue)'], ['all_open', 'All open leads'],
];
const BLANK = { name: '', assigned_to: '', pick: 'never_called', limit: 25, note: '' };

const NewList = ({ onMade }) => {
  const [form, setForm] = useState(BLANK);
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  useEffect(() => { api.get('users/').then((r) => setPeople(asList(r.data))).catch(() => setPeople([])); }, []);

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const made = await callListsApi.create(form);
      toast.success(`List made with ${made.total} leads`);
      setForm(BLANK);
      onMade();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not make the list'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="glass-card" style={{ padding: 16, marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end' }}>
      <div><label htmlFor="cl-name" className="ui-label">List name</label><input id="cl-name" className="glass-input" required maxLength={120} value={form.name} onChange={set('name')} /></div>
      <div>
        <label htmlFor="cl-person" className="ui-label">For</label>
        <select id="cl-person" className="glass-input" required value={form.assigned_to} onChange={set('assigned_to')}>
          <option value="">Choose a person</option>
          {people.filter((p) => p.is_active !== false).map((p) => <option key={p.id} value={p.id}>{p.username}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="cl-pick" className="ui-label">Which leads</label>
        <select id="cl-pick" className="glass-input" value={form.pick} onChange={set('pick')}>
          {PICKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div><label htmlFor="cl-limit" className="ui-label">At most</label><input id="cl-limit" className="glass-input" type="number" min="1" max="200" style={{ width: 90 }} value={form.limit} onChange={set('limit')} /></div>
      <div style={{ flex: 1, minWidth: 180 }}><label htmlFor="cl-note" className="ui-label">Note for them (optional)</label><input id="cl-note" className="glass-input" maxLength={300} value={form.note} onChange={set('note')} /></div>
      <button type="submit" className="btn-primary" disabled={busy}>Make list</button>
    </form>
  );
};

const CallLists = () => {
  const { can } = useAuth();
  const manage = can('calllists.manage');
  const [lists, setLists] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    callListsApi.list().then(setLists).catch((err) => setError(apiErrorMessage(err, 'Could not load the call lists')));
  }, []);
  useEffect(load, [load]);

  const show = async (list) => {
    if (open?.id === list.id) return setOpen(null);
    try {
      setOpen(await callListsApi.get(list.id));
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not open the list'));
    }
    return undefined;
  };

  const remove = async (list) => {
    if (!(await confirmDialog({ title: 'Delete this call list?', message: 'The leads are not changed.' }))) return;
    try {
      await callListsApi.remove(list.id);
      setOpen(null);
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not delete the list'));
    }
  };

  return (
    <div className="page-container">
      <h1 style={{ marginTop: 0 }}>Call lists</h1>
      <p style={{ color: 'var(--text-secondary)' }}>A list of leads for one person to call. Logging a call ticks the lead off. It never changes who owns a lead.</p>
      {manage && <NewList onMade={load} />}
      {error && <p role="alert">{error}</p>}
      {lists && lists.length === 0 && <p>No call lists yet.</p>}
      {(lists || []).map((l) => (
        <div key={l.id} className="glass-card" style={{ padding: 16, marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <strong>{l.name}</strong>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>For {l.assigned_to_name} · {l.done} of {l.total} done{l.note ? ` · ${l.note}` : ''}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn-secondary" aria-expanded={open?.id === l.id} onClick={() => show(l)}>{open?.id === l.id ? 'Hide' : 'Show'} leads</button>
              {manage && <button type="button" className="btn-secondary" onClick={() => remove(l)}>Delete</button>}
            </div>
          </div>
          {open?.id === l.id && (
            <ul style={{ margin: '12px 0 0', paddingLeft: 18 }}>
              {open.items.map((i) => (
                <li key={i.id}>{i.done_at ? '✔ ' : ''}<Link to={`/leads/${i.lead_id}`}>{i.name}</Link> · {i.stage_name || 'No stage'}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </div>
  );
};

export default CallLists;
