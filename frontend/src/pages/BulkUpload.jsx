import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';

const asList = (data) => (Array.isArray(data) ? data : data?.results || []);
const STATUS_LABEL = { ok: 'Will import', invalid: 'Needs fixing', duplicate_db: 'Already in CRM', duplicate_file: 'Repeated in file' };

const BulkUpload = () => {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [users, setUsers] = useState([]);
  const [assignMode, setAssignMode] = useState('none');
  const [assignIds, setAssignIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get('users/').then((res) => setUsers(asList(res.data).filter((u) => u.is_active !== false))).catch(() => {});
  }, []);

  const send = async (mode, mappingToUse = mapping) => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    if (Object.keys(mappingToUse).length) form.append('mapping', JSON.stringify(mappingToUse));
    if (mode === 'commit') form.append('assign', JSON.stringify({ mode: assignMode, user_ids: assignIds }));
    return api.post('leads/import_file/', form);
  };

  const runPreview = async (mappingToUse) => {
    setBusy(true);
    try {
      const res = await send('preview', mappingToUse);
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
      toast.success(`${res.data.created} leads imported`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'The upload failed'));
    } finally {
      setBusy(false);
    }
  };

  const toggleUser = (id) => setAssignIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const counts = preview?.counts;
  const canCommit = preview && !preview.missing_columns?.length && counts?.will_import > 0;

  return (
    <div className="page-container" style={{ maxWidth: 1000, margin: '0 auto' }}>
      <h1 style={{ marginTop: 0 }}><FileSpreadsheet size={22} aria-hidden="true" /> Bulk upload (CSV or Excel)</h1>
      <p style={{ color: 'var(--text-secondary)' }}>
        Upload a .csv or .xlsx file. You will see a preview with duplicates and problems before anything is saved.
        Leads uploaded here have no marketer or partner, so the lead-source commission share stays with the company.
        {' '}<Link to="/leads/import">Use the older import page</Link>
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
                <label key={t.key} style={{ display: 'block' }}>
                  <span className="ui-label">{t.label}{t.required ? ' *' : ''}</span>
                  <select
                    className="glass-input"
                    value={mapping[t.key] || ''}
                    onChange={(e) => setMapping((m) => ({ ...m, [t.key]: e.target.value }))}
                  >
                    <option value="">— not in my file —</option>
                    {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </label>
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
                Only the first group is imported; the rest are skipped.
              </p>
              {preview.problems?.length > 0 && (
                <div className="table-container">
                  <table className="data-table" style={{ minWidth: 560 }}>
                    <thead><tr><th>Row</th><th>Name</th><th>Phone</th><th>Result</th></tr></thead>
                    <tbody>
                      {preview.problems.slice(0, 30).map((p) => (
                        <tr key={p.row}>
                          <td>{p.row}</td><td>{p.name || '—'}</td><td>{p.phone || '—'}</td>
                          <td>{STATUS_LABEL[p.status]}{p.problems?.length ? `: ${p.problems.join(' ')}` : ''}</td>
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
              <button type="button" className="btn-primary" disabled={busy} onClick={commit}>
                {busy ? 'Importing…' : `Import ${counts.will_import} leads`}
              </button>
            </div>
          )}
        </>
      )}

      {result && (
        <div className="glass-card" style={{ padding: 16 }} role="status">
          <h2 style={{ marginTop: 0, fontSize: 16 }}>Done</h2>
          <p><strong>{result.created}</strong> leads imported, <strong>{result.skipped}</strong> skipped, <strong>{result.error_count}</strong> with errors.</p>
          <Link to="/leads" className="btn-primary">View leads</Link>
        </div>
      )}
    </div>
  );
};

export default BulkUpload;
