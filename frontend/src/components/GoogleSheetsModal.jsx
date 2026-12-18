import React from 'react';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import {
  X, FileSpreadsheet, Copy, Check, RefreshCw, Zap,
  ArrowRight, ChevronRight, Info,
  Shield, AlertCircle, CheckCircle2
} from 'lucide-react';
import api from '../api/client';
import { hasSeveralPipelines, stageLabel } from '../api/pipelines';
import { useAuth } from '../context/AuthContext';

// Public URL of the API that Google Apps Script will call. Set VITE_PUBLIC_API_URL
// (e.g. https://crm.example.com/api/) when the API lives on another host; otherwise it is
// derived from where this app is served, matching api/client.js.
const IS_LOCAL_HOST = ['localhost', '127.0.0.1'].includes(window.location.hostname);
const API_BASE = (import.meta.env.VITE_PUBLIC_API_URL
  || (IS_LOCAL_HOST ? 'http://localhost:8000/api/' : `${window.location.origin}/api/`)
).replace(/\/?$/, '/');
const CRM_ENDPOINT = `${API_BASE}leads/sheet_import/`;
const ENDPOINT_IS_LOCAL = /\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(CRM_ENDPOINT);

// Cryptographically random token (rejection sampling keeps the distribution uniform).
// Note: generated in the browser and stored by an admin-only endpoint; server-side
// generation would be stronger and is a backend follow-up.
const TOKEN_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const generateToken = (length = 40) => {
  const out = [];
  const limit = 256 - (256 % TOKEN_CHARS.length);
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) {
      if (b < limit) out.push(TOKEN_CHARS[b % TOKEN_CHARS.length]);
      if (out.length === length) break;
    }
  }
  return out.join('');
};

const errorText = (err, fallback) => {
  const data = err?.response?.data;
  if (!err?.response) return 'Network error: could not reach the server.';
  if (typeof data === 'string' && data.length < 300) return data;
  if (data?.detail) return String(data.detail);
  if (data && typeof data === 'object') {
    const [k, v] = Object.entries(data)[0] || [];
    if (k) return `${k}: ${Array.isArray(v) ? v[0] : v}`;
  }
  return fallback;
};

const GoogleSheetsModal = ({ isOpen, onClose, onRefresh }) => {
  const { can } = useAuth();
  const canManage = can('settings.integrations');
  const [step, setStep] = React.useState(1); // 1=Setup, 2=Script, 3=Done
  const [token, setToken] = React.useState('');
  const [stages, setStages] = React.useState([]);
  const [defaultStageId, setDefaultStageId] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [copiedToken, setCopiedToken] = React.useState(false);
  const [copiedScript, setCopiedScript] = React.useState(false);
  const [existing, setExisting] = React.useState(null);
  const [testResult, setTestResult] = React.useState(null);
  const [testing, setTesting] = React.useState(false);

  // Timers are tracked so none fire after the modal closes / unmounts
  const timersRef = React.useRef([]);
  const later = (fn, ms) => { timersRef.current.push(setTimeout(fn, ms)); };
  React.useEffect(() => () => { timersRef.current.forEach(clearTimeout); timersRef.current = []; }, []);
  React.useEffect(() => {
    if (!isOpen) { timersRef.current.forEach(clearTimeout); timersRef.current = []; }
  }, [isOpen]);

  // Esc closes the dialog
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  React.useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onCloseRef.current?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen]);

  React.useEffect(() => {
    if (!isOpen) return undefined;
    let cancelled = false;
    setStep(1);
    setTestResult(null);
    setCopiedToken(false);
    setCopiedScript(false);

    Promise.allSettled([api.get('stages/'), api.get('integrations/')]).then(([stagesRes, intRes]) => {
      if (cancelled) return;
      const stageList = stagesRes.status === 'fulfilled' && Array.isArray(stagesRes.value.data) ? stagesRes.value.data : [];
      setStages(stageList);
      const sheetsEntry = intRes.status === 'fulfilled' && Array.isArray(intRes.value.data)
        ? intRes.value.data.find(i => i.provider === 'sheets')
        : null;
      if (sheetsEntry && sheetsEntry.config_data?.import_token) {
        setExisting(sheetsEntry);
        setToken(sheetsEntry.config_data.import_token);
        setDefaultStageId(String(sheetsEntry.config_data.default_stage_id || stageList[0]?.id || ''));
        // Already set up and active: jump to the script step. If it was disconnected,
        // start at step 1 so saving re-enables it with the same token.
        setStep(sheetsEntry.is_connected ? 2 : 1);
      } else {
        setExisting(sheetsEntry || null);
        setToken(generateToken());
        setDefaultStageId(stageList[0] ? String(stageList[0].id) : '');
      }
      if (stagesRes.status === 'rejected' || intRes.status === 'rejected') {
        toast.error('Could not load the current Google Sheets settings.');
      }
    });
    return () => { cancelled = true; };
  }, [isOpen]);

  const handleSaveAndContinue = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const payload = {
        provider: 'sheets',
        is_connected: true,
        config_data: {
          import_token: token,
          default_stage_id: defaultStageId ? parseInt(defaultStageId, 10) : null,
        }
      };

      // The integrations endpoint is looked up by provider name, not numeric id
      if (existing) {
        await api.patch('integrations/sheets/', payload);
      } else {
        try {
          await api.post('integrations/', payload);
        } catch (err) {
          // Created meanwhile (e.g. another tab): update it instead
          if (err?.response?.status === 400) await api.patch('integrations/sheets/', payload);
          else throw err;
        }
      }

      toast.success('Google Sheets settings saved');
      onRefresh && onRefresh();
      setExisting({ provider: 'sheets', config_data: payload.config_data, is_connected: true });
      setStep(2);
    } catch (err) {
      toast.error(errorText(err, 'Failed to save Google Sheets settings'));
    } finally {
      setSaving(false);
    }
  };

  const copyText = async (text) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      toast.error('Copy failed: select the text and copy it manually.');
      return false;
    }
  };

  const handleCopyToken = async () => {
    if (!(await copyText(token))) return;
    setCopiedToken(true);
    later(() => setCopiedToken(false), 2000);
  };

  const handleCopyScript = async () => {
    if (!(await copyText(getAppsScript()))) return;
    setCopiedScript(true);
    later(() => setCopiedScript(false), 2500);
  };

  const handleRegenToken = () => {
    setToken(generateToken());
  };

  const handleTestEndpoint = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(CRM_ENDPOINT, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setTestResult({
        ok: true,
        message: (json.message || 'Endpoint is reachable.') + (ENDPOINT_IS_LOCAL ? ' (Note: Google cannot reach localhost; use the deployed URL for the real sheet.)' : '')
      });
    } catch {
      setTestResult({ ok: false, message: 'Cannot reach endpoint. Check server is running.' });
    } finally {
      setTesting(false);
    }
  };

  const getAppsScript = () => `// ══════════════════════════════════════════════════════════════
// CRM — Google Sheets Auto-Import Script
// Generated automatically — paste into your Google Sheet
// Extensions → Apps Script → paste → Save → Add Trigger
// ══════════════════════════════════════════════════════════════

const CRM_ENDPOINT = "${CRM_ENDPOINT}";
const IMPORT_TOKEN  = "${token}";
const HEADER_ROW    = 1; // Row number of your column headers

function importNewRowToCRM(e) {
  const sheet  = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  const lastRow = sheet.getLastRow();
  if (lastRow <= HEADER_ROW) return;

  const headers = sheet.getRange(HEADER_ROW, 1, 1, sheet.getLastColumn()).getValues()[0];
  const row     = sheet.getRange(lastRow, 1, 1, sheet.getLastColumn()).getValues()[0];

  // Skip if Name is empty
  if (!row[0]) return;

  // Build payload from headers and values
  const payload = {};
  headers.forEach((h, i) => {
    if (h && row[i] !== undefined && row[i] !== '') {
      payload[String(h).trim()] = String(row[i]).trim();
    }
  });

  const options = {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-Import-Token': IMPORT_TOKEN },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  try {
    const response = UrlFetchApp.fetch(CRM_ENDPOINT, options);
    const result   = JSON.parse(response.getContentText());

    // Write status to last column
    const statusCol = headers.length + 1;
    const statusMsg = result.status === 'created'
      ? '✅ Imported • ' + new Date().toLocaleString()
      : result.status === 'duplicate'
        ? '⚠️ Duplicate'
        : '❌ ' + (result.error || result.status);

    sheet.getRange(lastRow, statusCol).setValue(statusMsg);

  } catch (err) {
    const statusCol = headers.length + 1;
    sheet.getRange(lastRow, statusCol).setValue('❌ Error: ' + err.message);
  }
}

// ── How to set up the trigger ──────────────────────────────────
// 1. In Apps Script, click ⏰ Triggers (left sidebar clock icon)
// 2. Click "+ Add Trigger"  
// 3. Choose function: importNewRowToCRM
// 4. Event source: Spreadsheet
// 5. Event type: On change
// 6. Save
// ──────────────────────────────────────────────────────────────`;

  // Configuring the Sheets integration requires settings.integrations
  if (!isOpen || !canManage) return null;

  return (
    <div
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{
        position: 'fixed', inset: 0,
        background: 'rgba(15,23,42,0.6)',
        backdropFilter: 'blur(8px)',
        zIndex: 1000,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '20px'
      }}>
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheets-modal-title"
          initial={{ opacity: 0, scale: 0.95, y: 20 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          style={{
            background: '#ffffff',
            borderRadius: '20px',
            width: '100%',
            maxWidth: '620px',
            maxHeight: '90vh',
            overflowY: 'auto',
            boxShadow: '0 32px 64px -12px rgba(0,0,0,0.25)',
          }}
        >
          {/* Header */}
          <div style={{
            padding: '28px 32px 24px',
            borderBottom: '1px solid #f1f5f9',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            position: 'sticky', top: 0, background: '#fff', zIndex: 10, borderRadius: '20px 20px 0 0'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
              <div style={{
                width: '48px', height: '48px', borderRadius: '14px',
                background: 'linear-gradient(135deg, #0f9d5815, #0f9d5830)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#0f9d58'
              }}>
                <FileSpreadsheet size={24} />
              </div>
              <div>
                <h2 id="sheets-modal-title" style={{ fontSize: '20px', fontWeight: '800', color: '#0f172a' }}>Google Sheets Integration</h2>
                <p style={{ fontSize: '13px', color: '#64748b', marginTop: '2px' }}>Import new sheet rows (e.g. Meta lead-ad exports) into the CRM</p>
              </div>
            </div>
            <button type="button" aria-label="Close" autoFocus onClick={onClose} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '8px', cursor: 'pointer', color: '#64748b' }}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          {/* Step Indicator */}
          <div style={{ padding: '20px 32px 0', display: 'flex', gap: '8px', alignItems: 'center' }}>
            {['Setup', 'Apps Script', 'Done'].map((label, i) => {
              const stepNum = i + 1;
              const isActive = step === stepNum;
              const isDone = step > stepNum;
              return (
                <React.Fragment key={stepNum}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{
                      width: '28px', height: '28px', borderRadius: '50%',
                      background: isDone ? '#10b981' : isActive ? '#0f9d58' : '#e2e8f0',
                      color: isDone || isActive ? '#fff' : '#94a3b8',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '12px', fontWeight: '700', transition: 'all 0.2s'
                    }}>
                      {isDone ? <Check size={14} /> : stepNum}
                    </div>
                    <span style={{ fontSize: '13px', fontWeight: isActive ? '700' : '500', color: isActive ? '#0f172a' : '#94a3b8' }}>{label}</span>
                  </div>
                  {i < 2 && <div style={{ flex: 1, height: '1px', background: step > stepNum + 1 ? '#10b981' : '#e2e8f0' }} />}
                </React.Fragment>
              );
            })}
          </div>

          {/* Body */}
          <div style={{ padding: '24px 32px 32px' }}>

            {/* ── STEP 1: Setup ─────────────────────────────────────────── */}
            {step === 1 && (
              <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
                {/* Import Token */}
                <div style={{ marginBottom: '24px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '700', color: '#0f172a', marginBottom: '8px' }}>
                    <Shield size={14} color="#0f9d58" />
                    Import Token (Secret Key)
                  </label>
                  <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '10px' }}>
                    This token authenticates your Google Sheet to the CRM. Keep it secret.
                  </p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <div style={{
                      flex: 1, padding: '10px 14px',
                      background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px',
                      fontFamily: 'monospace', fontSize: '12px', color: '#475569',
                      wordBreak: 'break-all', lineHeight: '1.5'
                    }}>
                      {token}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <button type="button" onClick={handleCopyToken} aria-label="Copy import token" title="Copy token" style={{
                        padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0',
                        background: copiedToken ? '#10b981' : '#f8fafc', color: copiedToken ? '#fff' : '#475569',
                        cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s'
                      }}>
                        {copiedToken ? <Check size={16} /> : <Copy size={16} />}
                      </button>
                      <button type="button" onClick={handleRegenToken} aria-label="Generate a new token" title="Regenerate token (the old one stops working after you save)" style={{
                        padding: '10px', borderRadius: '10px', border: '1px solid #e2e8f0',
                        background: '#f8fafc', color: '#475569', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                      }}>
                        <RefreshCw size={16} />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Default Stage */}
                <div style={{ marginBottom: '28px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: '700', color: '#0f172a', marginBottom: '8px' }}>
                    <Zap size={14} color="#0f9d58" />
                    Default Stage for Imported Leads
                  </label>
                  <p style={{ fontSize: '12px', color: '#64748b', marginBottom: '10px' }}>
                    All leads from the sheet will start in this stage (and so in the pipeline that stage belongs to).
                  </p>
                  <select
                    aria-label="Default stage for imported leads"
                    value={defaultStageId}
                    onChange={e => setDefaultStageId(e.target.value)}
                    style={{
                      width: '100%', padding: '10px 14px', borderRadius: '10px',
                      border: '1px solid #e2e8f0', background: '#f8fafc',
                      fontSize: '14px', color: '#0f172a'
                    }}
                  >
                    {stages.map(s => (
                      <option key={s.id} value={s.id}>{stageLabel(s, hasSeveralPipelines(stages))}</option>
                    ))}
                  </select>
                </div>

                {/* Column Mapping Info */}
                <div style={{
                  background: '#f0fdf4', border: '1px solid #bbf7d0',
                  borderRadius: '12px', padding: '16px', marginBottom: '28px'
                }}>
                  <p style={{ fontSize: '13px', fontWeight: '700', color: '#166534', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Info size={14} /> Column Mapping (Auto-configured)
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {[
                      ['Name', 'Lead Name', 'required'],
                      ['District', 'Custom Field: District', ''],
                      ['Qualification', 'Custom Field: Qualification', ''],
                      ['Age', 'Custom Field: Age', ''],
                      ['Feedback 1', 'Activity Note (Initial Call)', ''],
                      ['Feedback 2', 'Activity Note (Follow-up)', ''],
                      ['Final Feedback', 'Activity Note (Final)', ''],
                    ].map(([col, target, badge]) => (
                      <div key={col} style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                        <span style={{ fontWeight: '600', color: '#166534', minWidth: '130px' }}>{col}</span>
                        <ArrowRight size={12} color="#22c55e" />
                        <span style={{ color: '#374151' }}>{target}</span>
                        {badge && <span style={{ fontSize: '10px', background: '#fef3c7', color: '#92400e', padding: '1px 6px', borderRadius: '4px', fontWeight: '700' }}>{badge}</span>}
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ marginBottom: '20px', fontSize: '12px', color: '#475569' }}>
                  <span style={{ fontWeight: '700', color: '#0f172a' }}>Webhook URL: </span>
                  <code style={{ wordBreak: 'break-all' }}>{CRM_ENDPOINT}</code>
                  {ENDPOINT_IS_LOCAL && (
                    <p role="note" style={{ marginTop: '6px', color: '#b45309', display: 'flex', gap: '6px', alignItems: 'flex-start' }}>
                      <AlertCircle size={14} style={{ flexShrink: 0, marginTop: '1px' }} aria-hidden="true" />
                      Google cannot reach a localhost address. Set VITE_PUBLIC_API_URL to the public API URL, or set this up from the deployed CRM.
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleSaveAndContinue}
                  disabled={saving || !token || !defaultStageId}
                  style={{
                    width: '100%', padding: '14px',
                    background: '#0f9d58', color: '#fff',
                    border: 'none', borderRadius: '12px',
                    fontSize: '15px', fontWeight: '700', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                    opacity: saving ? 0.7 : 1, transition: 'all 0.2s'
                  }}
                >
                  {saving ? 'Saving...' : <>Save & Get Apps Script <ChevronRight size={18} /></>}
                </button>
              </motion.div>
            )}

            {/* ── STEP 2: Apps Script ───────────────────────────────────── */}
            {step === 2 && (
              <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }}>
                <div style={{
                  background: '#f0fdf4', border: '1px solid #bbf7d0',
                  borderRadius: '12px', padding: '16px', marginBottom: '20px',
                  display: 'flex', alignItems: 'flex-start', gap: '12px'
                }}>
                  <CheckCircle2 size={20} color="#10b981" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div>
                    <p style={{ fontSize: '14px', fontWeight: '700', color: '#166534' }}>Integration configured!</p>
                    <p style={{ fontSize: '12px', color: '#4d7c0f', marginTop: '2px' }}>
                      Now paste this script into your Google Sheet to start auto-importing leads.
                    </p>
                  </div>
                </div>

                {/* Instructions */}
                <div style={{ marginBottom: '16px' }}>
                  <p style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a', marginBottom: '10px' }}>How to set up:</p>
                  {[
                    'Open your Google Sheet',
                    'Click Extensions → Apps Script',
                    'Delete any existing code, paste the script below',
                    'Click 💾 Save',
                    'Click ⏰ Triggers → Add Trigger → select importNewRowToCRM → On change → Save',
                  ].map((step, i) => (
                    <div key={i} style={{ display: 'flex', gap: '10px', marginBottom: '8px', alignItems: 'flex-start' }}>
                      <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: '#0f9d58', color: '#fff', fontSize: '11px', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: '1px' }}>{i + 1}</div>
                      <span style={{ fontSize: '13px', color: '#374151', lineHeight: '1.5' }}>{step}</span>
                    </div>
                  ))}
                </div>

                {/* Script Code */}
                <div style={{ position: 'relative', marginBottom: '20px' }}>
                  <pre style={{
                    background: '#0f172a', color: '#e2e8f0',
                    borderRadius: '12px', padding: '20px',
                    fontSize: '11px', lineHeight: '1.7',
                    overflowX: 'auto', maxHeight: '260px', overflowY: 'auto',
                    fontFamily: 'monospace', whiteSpace: 'pre'
                  }}>
                    {getAppsScript()}
                  </pre>
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    style={{
                      position: 'absolute', top: '12px', right: '12px',
                      background: copiedScript ? '#10b981' : 'rgba(255,255,255,0.1)',
                      border: '1px solid rgba(255,255,255,0.15)',
                      color: '#fff', borderRadius: '8px',
                      padding: '6px 12px', fontSize: '12px', fontWeight: '600',
                      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                      transition: 'all 0.2s'
                    }}
                  >
                    {copiedScript ? <><Check size={13} /> Copied!</> : <><Copy size={13} /> Copy Script</>}
                  </button>
                </div>

                {/* Test Endpoint */}
                <div style={{ marginBottom: '20px' }}>
                  <button
                    type="button"
                    onClick={handleTestEndpoint}
                    disabled={testing}
                    style={{
                      width: '100%', padding: '11px',
                      background: '#f8fafc', border: '1px solid #e2e8f0',
                      borderRadius: '10px', fontSize: '13px', fontWeight: '600',
                      cursor: 'pointer', color: '#475569',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px'
                    }}
                  >
                    <Zap size={15} /> {testing ? 'Testing...' : 'Test Endpoint Connection'}
                  </button>
                  {testResult && (
                    <div role="status" style={{
                      marginTop: '8px', padding: '10px 14px', borderRadius: '8px',
                      background: testResult.ok ? '#f0fdf4' : '#fef2f2',
                      border: `1px solid ${testResult.ok ? '#bbf7d0' : '#fecaca'}`,
                      fontSize: '13px', color: testResult.ok ? '#166534' : '#dc2626',
                      display: 'flex', alignItems: 'center', gap: '8px'
                    }}>
                      {testResult.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                      {testResult.message}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    style={{
                      flex: 1, padding: '12px',
                      background: '#f8fafc', border: '1px solid #e2e8f0',
                      borderRadius: '10px', fontSize: '14px', fontWeight: '600',
                      cursor: 'pointer', color: '#475569'
                    }}
                  >
                    ← Edit Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => { setStep(3); later(onClose, 1800); }}
                    style={{
                      flex: 2, padding: '12px',
                      background: '#0f9d58', color: '#fff',
                      border: 'none', borderRadius: '10px',
                      fontSize: '14px', fontWeight: '700', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px'
                    }}
                  >
                    All Done! ✓
                  </button>
                </div>
              </motion.div>
            )}

            {/* ── STEP 3: Done ──────────────────────────────────────────── */}
            {step === 3 && (
              <motion.div
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                style={{ textAlign: 'center', padding: '20px 0' }}
              >
                <div style={{ fontSize: '64px', marginBottom: '16px' }}>🎉</div>
                <h3 style={{ fontSize: '22px', fontWeight: '800', color: '#0f172a', marginBottom: '8px' }}>Integration Active!</h3>
                <p style={{ color: '#64748b', fontSize: '14px', lineHeight: '1.6' }}>
                  Once the Apps Script trigger is saved in your sheet,<br />
                  each new row will be imported into the CRM automatically.
                </p>
              </motion.div>
            )}
          </div>
        </motion.div>
    </div>
  );
};

export default GoogleSheetsModal;
