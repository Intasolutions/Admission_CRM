import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { fetchLostReasons } from '../api/lostReasons';

const LostReasonSettings = () => {
  const navigate = useNavigate();
  const [reasons, setReasons] = useState([]);
  const [name, setName] = useState('');
  const [needsNote, setNeedsNote] = useState(false);

  const load = useCallback(async () => {
    const res = await api.get('lost-reasons/');
    setReasons(Array.isArray(res.data) ? res.data : res.data?.results || []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get('lost-reasons/')
      .then((res) => { if (!cancelled) setReasons(Array.isArray(res.data) ? res.data : res.data?.results || []); })
      .catch(() => toast.error('Could not load the reasons'));
    return () => { cancelled = true; };
  }, []);

  const refresh = async () => { await load(); fetchLostReasons(true).catch(() => {}); };

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await api.post('lost-reasons/', { name: name.trim(), requires_note: needsNote, order: reasons.length + 1 });
      setName('');
      setNeedsNote(false);
      await refresh();
      toast.success('Reason added');
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not add the reason'));
    }
  };

  const patch = async (reason, body) => {
    try {
      await api.patch(`lost-reasons/${reason.id}/`, body);
      await refresh();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not save the change'));
    }
  };

  return (
    <div className="page-container" style={{ maxWidth: 760, margin: '0 auto' }}>
      <button type="button" className="btn-secondary" onClick={() => navigate('/settings')} style={{ marginBottom: 16 }}>
        <ArrowLeft size={14} aria-hidden="true" /> Settings
      </button>
      <h1 style={{ marginTop: 0 }}>Lost Reasons</h1>
      <p style={{ color: 'var(--text-secondary)' }}>
        The standard list staff choose from when a lead is marked Lost. Turn a reason off to hide it from the list without losing the history.
      </p>

      <form onSubmit={add} className="glass-card" style={{ padding: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <input className="glass-input" style={{ flex: '1 1 220px' }} aria-label="New reason" placeholder="New reason, e.g. Moved to another city" value={name} onChange={(e) => setName(e.target.value)} />
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" checked={needsNote} onChange={(e) => setNeedsNote(e.target.checked)} /> Needs a written note
        </label>
        <button type="submit" className="btn-primary"><Plus size={14} aria-hidden="true" /> Add</button>
      </form>

      <div className="glass-card" style={{ padding: 0 }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {reasons.map((r) => (
            <li key={r.id} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 16px', borderBottom: '1px solid var(--border-color)', opacity: r.is_active ? 1 : 0.55 }}>
              <span style={{ flex: 1, fontWeight: 600 }}>{r.name}{r.requires_note ? ' (note required)' : ''}</span>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={r.requires_note} onChange={(e) => patch(r, { requires_note: e.target.checked })} /> Note
              </label>
              <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" checked={r.is_active} onChange={(e) => patch(r, { is_active: e.target.checked })} /> On
              </label>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};

export default LostReasonSettings;
