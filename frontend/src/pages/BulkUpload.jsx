import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { apiErrorMessage } from '../api/errors';

const STATUS_LABEL = { ok: 'Will import', invalid: 'Needs fixing', duplicate_db: 'Already in CRM', duplicate_file: 'Repeated in file' };
const UPDATE_LABEL = { ...STATUS_LABEL, duplicate_db: 'Already in CRM (will be updated)' };

const BulkUpload = () => {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [users, setUsers] = useState([]);
  const [assignMode, setAssignMode] = useState('none');
  const [assignIds, setAssignIds] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [campaignId, setCampaignId] = useState('');
  const [updateExisting, setUpdateExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get('users/').then((res) => setUsers(asList(res.data).filter((u) => u.is_active !== false))).catch(() => {});
    api.get('campaigns/').then((res) => setCampaigns(asList(res.data))).catch(() => {});
  }, []);

  const send = async (mode, mappingToUse = mapping, update = updateExisting) => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    if (Object.keys(mappingToUse).length) form.append('mapping', JSON.stringify(mappingToUse));
    if (update) form.append('strategy', 'overwrite');
    if (mode === 'commit') {
      form.append('assign', JSON.stringify({ mode: assignMode, user_ids: assignIds }));
      if (campaignId) form.append('campaign', campaignId);
    }
    return api.post('leads/import_file/', form);
  };

  const runPreview = async (mappingToUse, update = updateExisting) => {
    setBusy(true);
    try {
      const res = await send('preview', mappingToUse, update);
      setPreview(res.data);
      setMapping(res.data.mapping || {});
      setResult(null);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not read this file'));
    } finally {
      setBusy(false);
    }
  };

  const onFile = (e) => {
    const chosen = e.target.files?.[0] || null;
    setFile(chosen);
    setPreview(null);
    setResult(null);
    setMapping({});
    setUpdateExisting(false);
  };

  const commit = async () => {
    if (assignMode !== 'none' && assignIds.length === 0) {
      toast.error('Choose who the leads should go to.');
      return;
    }
    setBusy(true);
    try {
      const res = await send('commit');
      setResult(res.data);
      setPreview(null);
      toast.success(res.data.updated ? `${res.data.created} leads imported, ${res.data.updated} updated` : `${res.data.created} leads imported`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'The upload failed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleUser = (id) => setAssignIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const counts = preview?.counts;
  const willUpdate = updateExisting ? (counts?.will_update || 0) : 0;
  const canCommit = preview && !preview.missing_columns?.length && (counts?.will_import > 0 || willUpdate > 0);

  return (
    <div className="page-container" style={{ maxWidth: 1000, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0 }}><FileSpreadsheet size={22} aria-hidden="true" /> Bulk Upload</h1>
      <p style={{ color: 'var(--text-secondary)' }}>
        Upload a .csv or .xlsx file. You will see a preview with duplicates and problems before anything is saved.
        Columns for your Custom Fields can be matched too.
        Leads uploaded here have no marketer or partner, so the lead-source commission share stays with the company.
      </p>

      <div className="glass-card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="file" accept=".csv,.xlsx" aria-label="Lead file" onChange={onFile} />
        <button type="button" className="btn-primary" disabled={!file || busy} onClick={() => runPreview({})}>
          <Upload size={14} aria-hidden="true" /> {busy ? 'Reading…' : 'Preview'}
        </button>
        <a className="btn-secondary" href={`${api.defaults.baseURL || ''}leads/import_template/`} onClick={async (e) => {
          e.preventDefault();
          try {
            const res = await api.get('leads/import_template/', { responseType: 'blob' });
            const url = URL.createObjectURL(res.data);
            const a = document.createElement('a');
            a.href = url; a.download = 'lead_import_template.csv'; a.click();
            URL.revokeObjectURL(url);
          } catch (err) { toast.error(apiErrorMessage(err, 'Could not download the template')); }
        }}><Download size={14} aria-hidden="true" /> Template</a>
      </div>

      {preview && (
        <>
          <div className="glass-card" style={{ padding: 16, marginBottom: 16 }}>
            <h2 style={{ marginTop: 0, fontSize: 16 }}>1. Match your columns</h2>
            <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              {preview.targets.map((t) => (
                // The name is tied to the select with aria-labelledby. A wrapping <label> would also read out every
                // column name in the file (the option texts) as part of the select's name.
                <div key={t.key} style={{ display: 'block' }}>
                  <span className="ui-label" id={`map-${t.key}`}>{t.label}{t.required ? ' *' : ''}</span>
                  <select
                    className="glass-input"
                    aria-labelledby={`map-${t.key}`}
                    value={mapping[t.key] || ''}
                    onChange={(e) => setMapping((m) => ({ ...m, [t.key]: e.target.value }))}
                  >
                    <option value="">— not in my file —</option>
                    {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <button type="button" className="btn-secondary" style={{ marginTop: 12 }} disabled={busy} onClick={() => runPreview(mapping)}>Update preview</button>
            {preview.missing_columns?.length > 0 && (
              <p role="alert" className="ui-field-error">Still needed: {preview.missing_columns.join(', ')}.</p>
            )}
          </div>

          {counts && (
            <div className="glass-card" style={{ padding: 16, marginBottom: 16 }}>
              <h2 style={{ marginTop: 0, fontSize: 16 }}>2. Check the preview ({preview.total} rows)</h2>
              <p>
                <strong>{counts.will_import}</strong> will be imported · <strong>{counts.invalid}</strong> need fixing ·{' '}
                <strong>{counts.duplicate_in_crm}</strong> already in the CRM · <strong>{counts.duplicate_in_file}</strong> repeated in the file.
                {updateExisting
                  ? ' Leads already in the CRM are updated with this file; the rest of the last two groups are skipped.'
                  : ' Only the first group is imported; the rest are skipped.'}
              </p>
              {preview.can_update_existing && counts.duplicate_in_crm > 0 && (
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                  <input
                    type="checkbox"
                    checked={updateExisting}
                    disabled={busy}
                    onChange={(e) => { setUpdateExisting(e.target.checked); runPreview(mapping, e.target.checked); }}
                  />
                  Update the {counts.duplicate_in_crm} leads already in the CRM instead of skipping them (matched by phone number, or e-mail)
                </label>
              )}
              {preview.problems?.length > 0 && (
                <div className="table-container">
                  <table className="data-table" style={{ minWidth: 560 }}>
                    <thead><tr><th>Row</th><th>Name</th><th>Phone</th><th>Result</th></tr></thead>
                    <tbody>
                      {preview.problems.slice(0, 30).map((p) => (
                        <tr key={p.row}>
                          <td>{p.row}</td><td>{p.name || '—'}</td><td>{p.phone || '—'}</td>
                          <td>{(updateExisting ? UPDATE_LABEL : STATUS_LABEL)[p.status]}{p.problems?.length ? `: ${p.problems.join(' ')}` : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {canCommit && (
            <div className="glass-card" style={{ padding: 16 }}>
              <h2 style={{ marginTop: 0, fontSize: 16 }}>3. Who gets these leads?</h2>
              <div role="radiogroup" aria-label="Assignment" style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 12 }}>
                {[['none', 'Shared Sales queue'], ['user', 'One person'], ['round_robin', 'Share equally']].map(([value, label]) => (
                  <label key={value} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input type="radio" name="assign" checked={assignMode === value} onChange={() => { setAssignMode(value); setAssignIds([]); }} /> {label}
                  </label>
                ))}
              </div>
              {assignMode !== 'none' && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {users.map((u) => (
                    <label key={u.id} className="rbac-chip" style={{ cursor: 'pointer' }}>
                      <input
                        type={assignMode === 'user' ? 'radio' : 'checkbox'}
                        name="assignees"
                        checked={assignIds.includes(u.id)}
                        onChange={() => (assignMode === 'user' ? setAssignIds([u.id]) : toggleUser(u.id))}
                      /> {u.username}
                    </label>
                  ))}
                </div>
              )}
              {campaigns.length > 0 && (
                <label style={{ display: 'block', maxWidth: 360, marginBottom: 12 }}>
                  <span className="ui-label">Campaign (optional)</span>
                  <select className="glass-input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                    <option value="">— none —</option>
                    {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              )}
              <button type="button" className="btn-primary" disabled={busy} onClick={commit}>
                {busy ? 'Importing…' : `Import ${counts.will_import} leads${willUpdate ? ` and update ${willUpdate}` : ''}`}
              </button>
            </div>
          )}
        </>
      )}

      {result && (
        <div className="glass-card" style={{ padding: 16 }} role="status">
          <h2 style={{ marginTop: 0, fontSize: 16 }}>Done</h2>
          <p><strong>{result.created}</strong> leads imported, {result.updated > 0 && <><strong>{result.updated}</strong> updated, </>}<strong>{result.skipped}</strong> skipped, <strong>{result.error_count}</strong> with errors.</p>
          <Link to="/leads" className="btn-primary">View leads</Link>
        </div>
      )}
    </div>
  );
};

export default BulkUpload;
