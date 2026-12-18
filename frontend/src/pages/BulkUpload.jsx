import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, FileSpreadsheet, Upload } from 'lucide-react';
import { toast } from 'react-hot-toast';
import api from '../api/client';
import { asList } from '../api/lists';
import { apiErrorMessage } from '../api/errors';
import usePipelines from '../features/pipelines/usePipelines';
import PipelineSelect from '../features/pipelines/PipelineSelect';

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
  const { pipelines, active: activeOnes, defaultPipeline } = usePipelines();
  // '' = the standard pipeline. Only used when no campaign is chosen: a campaign decides the pipeline itself
  const [pipelineChoice, setPipelineChoice] = useState('');
  const [updateExisting, setUpdateExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.get('users/').then((res) => setUsers(asList(res.data).filter((u) => u.is_active !== false))).catch(() => {});
    api.get('campaigns/').then((res) => setCampaigns(asList(res.data))).catch(() => {});
  }, []);

  // The pipeline the leads will really go to: the campaign's when a campaign is chosen, else the one chosen, else the standard one
  const pipelineFor = (choice, campaign) => {
    if (campaign) {
      const fromCampaign = campaigns.find((c) => String(c.id) === String(campaign))?.default_pipeline_id;
      if (fromCampaign) return String(fromCampaign);
    }
    if (choice) return choice;
    return defaultPipeline ? String(defaultPipeline.id) : '';
  };
  const effectivePipelineId = pipelineFor(pipelineChoice, campaignId);
  const effectivePipeline = pipelines.find((p) => String(p.id) === effectivePipelineId) || null;
  const chosenCampaign = campaigns.find((c) => String(c.id) === String(campaignId)) || null;

  // `over` = { pipelineId, campaign } when the screen has just changed them and the state is not updated yet.
  // With a campaign only the campaign is sent (it decides the pipeline); without one, the pipeline chosen.
  const send = async (mode, mappingToUse = mapping, update = updateExisting, over = {}) => {
    const campaign = over.campaign !== undefined ? over.campaign : campaignId;
    const pipelineId = over.pipelineId !== undefined ? over.pipelineId : effectivePipelineId;
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    if (Object.keys(mappingToUse).length) form.append('mapping', JSON.stringify(mappingToUse));
    if (update) form.append('strategy', 'overwrite');
    if (campaign) form.append('campaign', campaign);
    else if (pipelineId) form.append('pipeline_id', pipelineId);
    if (mode === 'commit') {
      form.append('assign', JSON.stringify({ mode: assignMode, user_ids: assignIds }));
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

  // The pipeline changed after a preview: the columns of its own fields are different, so read the file again.
  // Columns matched by hand for the standard details (name, phone ...) are kept; the pipeline's own fields are matched by name.
  const previewAgainFor = async (over) => {
    setBusy(true);
    try {
      const guessed = await send('preview', {}, updateExisting, over);
      const kept = Object.fromEntries(Object.entries(mapping).filter(([key]) => !key.startsWith('custom_')));
      const merged = { ...guessed.data.mapping, ...kept };
      const same = JSON.stringify(merged) === JSON.stringify(guessed.data.mapping);
      const res = same ? guessed : await send('preview', merged, updateExisting, over);
      setPreview(res.data);
      setMapping(res.data.mapping || {});
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not read this file again for the new pipeline'));
    } finally {
      setBusy(false);
    }
  };

  const changePipeline = (value) => {
    const next = pipelineFor(value, '');
    setPipelineChoice(value);
    if (preview && file && next && next !== effectivePipelineId) previewAgainFor({ pipelineId: next, campaign: '' });
  };

  const changeCampaign = (value) => {
    // A campaign decides the pipeline, so a pipeline picked by hand is dropped
    const next = pipelineFor('', value);
    setCampaignId(value);
    setPipelineChoice('');
    if (preview && file && next && next !== effectivePipelineId) previewAgainFor({ pipelineId: next, campaign: value });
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

      <div className="glass-card" style={{ padding: 16, marginBottom: 16, display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {campaigns.length > 0 && (
          <label style={{ display: 'block', flex: '1 1 240px', maxWidth: 360 }}>
            <span className="ui-label">Campaign (optional)</span>
            <select className="glass-input" value={campaignId} onChange={(e) => changeCampaign(e.target.value)}>
              <option value="">— none —</option>
              {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        {chosenCampaign && effectivePipeline && (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }} data-testid="import-pipeline-text">
            Pipeline: <strong>{effectivePipeline.name}</strong> (set by the campaign)
          </p>
        )}
        {!chosenCampaign && activeOnes.length > 1 && (
          <div style={{ flex: '1 1 240px', maxWidth: 360 }}>
            <label htmlFor="import-pipeline" className="ui-label">Pipeline for these leads</label>
            <PipelineSelect
              id="import-pipeline"
              value={pipelineChoice}
              onChange={changePipeline}
              pipelines={pipelines}
              onlyActive
              emptyLabel={`Standard${effectivePipeline ? ` (${effectivePipeline.name})` : ''}`}
            />
          </div>
        )}
        {!chosenCampaign && activeOnes.length <= 1 && effectivePipeline && (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>Leads go to the <strong>{effectivePipeline.name}</strong> pipeline.</p>
        )}
      </div>

      {preview && (
        <>
          <div className="glass-card" style={{ padding: 16, marginBottom: 16 }}>
            <h2 style={{ marginTop: 0, fontSize: 16 }}>1. Match your columns</h2>
            {preview.pipeline_name && (
              <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--text-secondary)' }}>
                These leads will go to the <strong>{preview.pipeline_name}</strong> pipeline, so the columns of its own fields are listed below.
              </p>
            )}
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
              <p role="alert" className="ui-field-error">
                Still needed: {preview.missing_columns.join(', ')}.
                {preview.pipeline_name ? ` Leads of the ${preview.pipeline_name} pipeline cannot be saved without these.` : ''}
              </p>
            )}
            {preview.other_pipeline_columns?.length > 0 && (
              <div className="rbac-banner rbac-banner--warning" role="note" style={{ marginTop: 12, marginBottom: 0 }}>
                <span>
                  These columns will be ignored: {preview.other_pipeline_columns.map((c) => c.column).join(', ')}.
                  {' '}The {preview.pipeline_name || 'chosen'} pipeline does not use {preview.other_pipeline_columns.length === 1 ? 'that field' : 'those fields'}.
                  Choose another pipeline, or add the field to this one in Settings, if you want to keep {preview.other_pipeline_columns.length === 1 ? 'it' : 'them'}.
                </span>
              </div>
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
