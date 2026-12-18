import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, RotateCcw, Search } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { apiErrorMessage } from '../api/errors';
import { fetchLostReasons } from '../api/lostReasons';
import Dialog from '../components/ui/Dialog';

const fmtDate = (v) => (v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const RestoreDialog = ({ lead, stages: allStages, onClose, onDone }) => {
  // A restored lead stays in its own pipeline, so only that pipeline's stages are offered
  const stages = lead.pipeline_id ? allStages.filter((s) => String(s.pipeline_id) === String(lead.pipeline_id)) : allStages;
  const [stageId, setStageId] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!stageId || !reason.trim()) {
      toast.error('Choose a stage and write why this lead is being restored.');
      return;
    }
    setSaving(true);
    try {
      await api.post(`lost-vault/${lead.id}/restore/`, { stage: Number(stageId), reason: reason.trim() });
      toast.success(`${lead.name} was restored`);
      onDone();
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not restore this lead'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Restore "${lead.name}"`}
      maxWidth={480}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="restore-form" className="btn-primary" disabled={saving}>{saving ? 'Restoring…' : 'Restore lead'}</button>
        </>
      )}
    >
      <form id="restore-form" onSubmit={submit} noValidate>
        <p className="ui-dialog-message">
          The lead goes back into {lead.pipeline_name ? <>the <strong>{lead.pipeline_name}</strong> pipeline</> : 'its pipeline'} and the team can see it again. The restore is recorded in its history.
        </p>
        <label htmlFor="restore-stage" className="ui-label">Restore into stage *</label>
        <select id="restore-stage" className="glass-input" value={stageId} onChange={(e) => setStageId(e.target.value)} data-autofocus="">
          <option value="">Choose a stage…</option>
          {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <label htmlFor="restore-reason" className="ui-label" style={{ marginTop: 12 }}>Why is it being restored? *</label>
        <textarea id="restore-reason" className="glass-input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} style={{ resize: 'vertical' }} />
      </form>
    </Dialog>
  );
};

const LostVault = () => {
  const [leads, setLeads] = useState([]);
  const [stages, setStages] = useState([]);
  const [reasons, setReasons] = useState([]);
  const [reasonFilter, setReasonFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [restoring, setRestoring] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = { no_pagination: true };
      if (reasonFilter) params.reason = reasonFilter;
      if (search.trim()) params.search = search.trim();
      const res = await api.get('lost-vault/', { params });
      setLeads(asList(res.data));
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not load the Lost Vault'));
    } finally {
      setLoading(false);
    }
  }, [reasonFilter, search]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  useEffect(() => {
    fetchLostReasons().then(setReasons).catch(() => {});
    api.get('stages/').then((res) => setStages(asList(res.data))).catch(() => {});
  }, []);

  const restorable = stages.filter((s) => !['lost', 'next_intake', 'domestic', 'closed'].includes(s.kind));

  return (
    <div className="page-container" style={{ maxWidth: '1200px', margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Archive size={24} aria-hidden="true" />
        <div>
          <h1 style={{ margin: 0, fontSize: 'var(--font-xl, 22px)' }}>Lost Vault</h1>
          <p style={{ margin: 0, color: 'var(--text-secondary)' }}>
            Every lead marked Lost. Only Admin can see these, check the proof, and restore a lead when it is justified.
          </p>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 220px' }}>
          <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 10, top: 11, color: 'var(--text-secondary)' }} />
          <input className="glass-input" style={{ width: '100%', paddingLeft: 32 }} placeholder="Search by name" aria-label="Search lost leads" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className="glass-input" aria-label="Filter by reason" value={reasonFilter} onChange={(e) => setReasonFilter(e.target.value)} style={{ flex: '0 1 240px' }}>
          <option value="">All reasons</option>
          {reasons.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
          <table className="data-table" style={{ minWidth: 720 }}>
            <thead>
              <tr><th>Student</th><th>Reason</th><th>Last owner</th><th>Marked lost</th><th aria-label="Actions" /></tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24 }}>Loading…</td></tr>}
              {!loading && leads.length === 0 && <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24 }}>No lost leads.</td></tr>}
              {leads.map((lead) => (
                <tr key={lead.id}>
                  <td><Link to={`/leads/${lead.id}`}>{lead.name}</Link></td>
                  <td style={{ whiteSpace: 'pre-wrap' }}>{lead.lost_reason || '—'}</td>
                  <td>{lead.assigned_to_name || '—'}</td>
                  <td>{fmtDate(lead.updated_at)}</td>
                  <td style={{ textAlign: 'right' }}>
                    <Link to={`/leads/${lead.id}`} className="btn-secondary" style={{ marginRight: 8 }}>View proof</Link>
                    <button type="button" className="btn-primary" onClick={() => setRestoring(lead)}>
                      <RotateCcw size={14} aria-hidden="true" /> Restore
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {restoring && (
        <RestoreDialog
          lead={restoring}
          stages={restorable}
          onClose={() => setRestoring(null)}
          onDone={() => { setRestoring(null); load(); }}
        />
      )}
    </div>
  );
};

export default LostVault;
