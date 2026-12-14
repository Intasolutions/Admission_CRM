import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  FileSpreadsheet, Check, AlertTriangle,
  ArrowLeft, CheckCircle2, AlertCircle, Download
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import Papa from 'papaparse';
import toast from 'react-hot-toast';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';

const STORAGE_KEYS = ['import_csv_data', 'import_csv_headers', 'import_mapping'];
const clearImportSession = () => STORAGE_KEYS.forEach(k => sessionStorage.removeItem(k));
const asList = (data) => (Array.isArray(data) ? data : (data?.results || []));

const STEPS = [
  'Upload CSV',
  'Field Mapping',
  'Data Preview',
  'Duplicate Logic',
  'Final Import'
];

const ImportLeads = () => {
  const navigate = useNavigate();
  const { can } = useAuth();
  const canImport = can('leads.import');
  const [currentStep, setCurrentStep] = useState(0);
  const [file, setFile] = useState(null);
  const [headers, setHeaders] = useState([]);
  const [csvData, setCsvData] = useState([]);
  const [mapping, setMapping] = useState({});
  const [duplicateStrategy, setDuplicateStrategy] = useState('skip');

  useEffect(() => {
    // Restore from session storage if available
    const savedData = sessionStorage.getItem('import_csv_data');
    const savedHeaders = sessionStorage.getItem('import_csv_headers');
    const savedMapping = sessionStorage.getItem('import_mapping');
    if (savedData && savedHeaders) {
      try {
        setCsvData(JSON.parse(savedData));
        setHeaders(JSON.parse(savedHeaders));
        if (savedMapping) setMapping(JSON.parse(savedMapping));
      } catch {
        clearImportSession();
      }
    }
  }, []);
  const [systemFields, setSystemFields] = useState([
    { id: 'name', label: 'Lead Name', required: true },
    { id: 'email', label: 'Email Address', required: false },
    { id: 'phone', label: 'Phone Number', required: false },
    { id: 'company', label: 'Company Name', required: false },
    { id: 'lead_source', label: 'Lead Source', required: false },
    { id: 'import_note_1', label: 'Activity Note 1 (e.g. Stage 1)', required: false },
    { id: 'import_note_2', label: 'Activity Note 2 (e.g. Stage 2)', required: false },
    { id: 'import_note_3', label: 'Activity Note 3 (e.g. Stage 3)', required: false }
  ]);
  const [importStatus, setImportStatus] = useState({ total: 0, completed: 0, skipped: 0, error_count: 0, errors: [] });
  const [loading, setLoading] = useState(false);
  const [importFailed, setImportFailed] = useState(false);
  const importInFlight = useRef(false);
  const [campaigns, setCampaigns] = useState([]);
  const [selectedCampaign, setSelectedCampaign] = useState('');

  useEffect(() => {
    if (!canImport) return;
    // Fetch custom fields and campaigns
    // Load independently so one failing endpoint does not hide the other
    Promise.allSettled([
      api.get('custom-fields/'),
      api.get('campaigns/')
    ]).then(([res, campRes]) => {
      if (res.status === 'fulfilled') {
        const customs = asList(res.value.data).map(f => ({ id: `custom_${f.id}`, label: f.label, required: false }));
        setSystemFields(prev => [...prev.filter(f => !f.id.startsWith('custom_')), ...customs]);
      } else {
        toast.error('Could not load custom fields; only standard fields can be mapped.');
      }
      if (campRes.status === 'fulfilled') {
        setCampaigns(asList(campRes.value.data));
      } else {
        toast.error('Could not load campaigns.');
      }
    });
  }, [canImport]);

  const handleFileChange = (e) => {
    const f = e.target.files[0];
    // Reset so picking the same file again still triggers onChange
    e.target.value = '';
    if (f) {
      sessionStorage.removeItem('import_mapping');
      setFile(f);
      Papa.parse(f, {
        header: true,
        skipEmptyLines: 'greedy',
        transformHeader: (header) => header.trim(), // Crucial for Excel exports
        complete: (results) => {
          if (results.meta && results.meta.fields && results.meta.fields.length > 0) {
            const cleanedHeaders = results.meta.fields.filter(h => h && h.trim().length > 0);
            setHeaders(cleanedHeaders);
            setCsvData(results.data);
            
            // Persist to session storage to avoid data loss on refresh
            sessionStorage.setItem('import_csv_data', JSON.stringify(results.data));
            sessionStorage.setItem('import_csv_headers', JSON.stringify(cleanedHeaders));
            
            // Intelligence: Try to auto-map based on common synonyms
            const initialMapping = {};
            systemFields.forEach(sf => {
              const label = sf.label.toLowerCase();
              const id = sf.id.toLowerCase();
              
              const match = cleanedHeaders.find(h => {
                const header = h.toLowerCase();
                return header === label || 
                       header === id || 
                       header.includes(id) || 
                       label.includes(header) ||
                       (id === 'name' && (header.includes('name') || header.includes('customer'))) ||
                       (id === 'email' && header.includes('mail')) ||
                       (id === 'phone' && (header.includes('phone') || header.includes('mobile') || header.includes('contact') || header === 'number'))
              });
              
              if (match) initialMapping[sf.id] = match;
            });
            setMapping(initialMapping);
            sessionStorage.setItem('import_mapping', JSON.stringify(initialMapping));
            setCurrentStep(1);
          } else {
            toast.error("Unable to detect headers in this CSV. Please make sure the first row contains column labels.");
          }
        },
        error: (err) => {
          console.error("CSV Parse Error:", err);
          toast.error(`Error reading file: ${err.message}`);
        }
      });
    }
  };

  const handleMappingChange = (sysFieldId, csvHeader) => {
    const newMapping = { ...mapping, [sysFieldId]: csvHeader };
    setMapping(newMapping);
    sessionStorage.setItem('import_mapping', JSON.stringify(newMapping));
  };

  const getMappedPreview = () => {
    return csvData.slice(0, 3).map(row => {
      const lead = {};
      Object.entries(mapping).forEach(([sysId, csvHeader]) => {
        if (csvHeader) lead[sysId] = row[csvHeader];
      });
      return lead;
    });
  };

  const startImport = async () => {
    // Guard against double clicks / repeated submits creating duplicate leads
    if (importInFlight.current) return;
    importInFlight.current = true;
    setLoading(true);
    setImportFailed(false);
    setCurrentStep(4);
    
    const mappedLeads = csvData.map(row => {
      const lead = { custom_data: {} };
      Object.entries(mapping).forEach(([sysId, csvHeader]) => {
        if (!csvHeader) return;
        
        if (sysId.startsWith('custom_')) {
          const actualFieldId = sysId.replace('custom_', '');
          lead.custom_data[actualFieldId] = row[csvHeader];
        } else {
          lead[sysId] = row[csvHeader];
        }
      });
      if (selectedCampaign) lead.campaign = selectedCampaign;
      return lead;
    });

    if (mappedLeads.length === 0) {
      toast.error('There is no data to import. Please re-upload your CSV file.');
      setLoading(false);
      importInFlight.current = false;
      setCurrentStep(0);
      return;
    }

    try {
      const res = await api.post('leads/bulk_import/', {
        leads: mappedLeads,
        strategy: duplicateStrategy
      });
      
      setImportStatus({
        total: mappedLeads.length,
        completed: res.data.created || 0,
        updated: res.data.updated || 0,
        skipped: res.data.skipped || 0,
        error_count: res.data.error_count || 0,
        errors: res.data.errors || []
      });
      // The file has been processed; do not restore it on the next visit
      clearImportSession();
      toast.success(`Import finished: ${res.data.created || 0} created, ${res.data.updated || 0} updated.`);
    } catch (err) {
      console.error('Import failed:', err);
      const detail = err.response?.data?.detail || err.response?.data?.error;
      setImportFailed(true);
      setImportStatus(prev => ({ ...prev, errors: [{ message: detail || 'Import failed: the server could not process this file.' }] }));
      toast.error(detail || 'Import failed. No leads were imported.');
    } finally {
      setLoading(false);
      importInFlight.current = false;
    }
  };

  const downloadTemplate = () => {
    const csvRows = systemFields.map(f => f.label).join(',');
    
    const blob = new Blob([csvRows], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('hidden', '');
    a.setAttribute('href', url);
    a.setAttribute('download', 'crm_leads_template.csv');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!canImport) {
    return (
      <div className="page-container">
        <div className="glass-card" role="alert" style={{ textAlign: 'center', padding: '48px 24px' }}>
          <h1 style={{ fontSize: '22px', marginBottom: '8px' }}>No access</h1>
          <p style={{ color: 'var(--text-secondary)' }}>You don't have permission to import leads. Ask an administrator if you need it.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-container" style={{ maxWidth: '1000px', margin: '0 auto' }}>
      <button
        type="button"
        onClick={() => navigate('/leads')}
        className="btn-text"
        style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}
      >
        <ArrowLeft size={18} aria-hidden="true" /> Exit Import
      </button>

      <section className="page-header-responsive" style={{ marginBottom: '40px' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-3xl)', fontWeight: '800', marginBottom: '8px' }}>Import Leads</h1>
          <p style={{ color: 'var(--text-secondary)' }}>Upload a CSV, map its columns, preview the result and choose how duplicates are handled.</p>
        </div>
      </section>

      {/* Progress Steps */}
      <ol aria-label="Import progress" style={{ listStyle: 'none', display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '40px', position: 'relative', overflowX: 'auto', paddingBottom: '16px' }}>
        <li aria-hidden="true" style={{ position: 'absolute', top: '15px', left: '20px', right: '20px', height: '2px', background: 'var(--border-color)', zIndex: 0 }}></li>
        {STEPS.map((step, idx) => {
          const done = idx < currentStep;
          const current = idx === currentStep;
          return (
            <li key={step} aria-current={current ? 'step' : undefined} style={{ zIndex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', minWidth: '72px' }}>
              <span style={{
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                background: done ? 'var(--success-text)' : current ? 'var(--accent-primary)' : 'var(--bg-secondary)',
                border: done || current ? 'none' : '2px solid var(--border-strong)',
                color: done || current ? '#ffffff' : 'var(--text-secondary)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '12px',
                fontWeight: 'bold',
                transition: 'background 0.3s ease'
              }}>
                {done ? <Check size={16} aria-hidden="true" /> : idx + 1}
              </span>
              <span style={{ fontSize: 'var(--font-xs)', fontWeight: '700', textTransform: 'uppercase', textAlign: 'center', color: current ? 'var(--accent-primary)' : 'var(--text-secondary)' }}>
                {step}{done && <span className="sr-only"> (completed)</span>}
              </span>
            </li>
          );
        })}
      </ol>

      <div className="glass-card" style={{ padding: 'clamp(20px, 5vw, 40px)', minHeight: '440px', display: 'flex', flexDirection: 'column' }}>
        <AnimatePresence mode="wait">
          {currentStep === 0 && (
            <motion.div 
              key="s0"
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}
              style={{ textAlign: 'center', margin: 'auto' }}
            >
              <div style={{ width: '80px', height: '80px', borderRadius: '24px', background: 'var(--accent-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 24px', color: 'var(--accent-primary)' }}>
                <FileSpreadsheet size={40} aria-hidden="true" />
              </div>
              <h2 style={{ marginBottom: '12px' }}>Upload your Data Source</h2>
              <p style={{ color: 'var(--text-secondary)', marginBottom: '32px' }}>Pick a CSV file with headers. We'll handle the rest.</p>
              
              <div style={{ marginBottom: '32px', textAlign: 'left', maxWidth: '400px', margin: '0 auto 32px' }}>
                <label htmlFor="import-campaign" style={{ display: 'block', marginBottom: '8px', fontSize: 'var(--font-sm)', fontWeight: '600' }}>Target Campaign (Optional)</label>
                <select
                  id="import-campaign"
                  aria-describedby="import-campaign-help"
                  className="glass-input"  
                  value={selectedCampaign} 
                  onChange={e => setSelectedCampaign(e.target.value)}
                >
                  <option value="">-- No Campaign Association --</option>
                  {campaigns.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <p id="import-campaign-help" style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', marginTop: '4px' }}>All imported leads will be tagged with this campaign.</p>
              </div>

              <div style={{ display: 'flex', gap: '16px', justifyContent: 'center', flexWrap: 'wrap' }}>
                {/* Visually hidden (not display:none) so the file input stays keyboard-focusable */}
                <label className="btn-primary file-trigger" style={{ cursor: 'pointer', padding: '16px 32px' }}>
                  Select CSV File
                  <input type="file" className="sr-only" accept=".csv,text/csv" onChange={handleFileChange} />
                </label>
                <button type="button" className="btn-secondary" onClick={downloadTemplate}>
                  <Download size={18} aria-hidden="true" /> Download Template
                </button>
              </div>
            </motion.div>
          )}

          {currentStep === 1 && (
            <motion.div key="s1" initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ width: '100%' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '24px' }}>
                <div>
                  <h2 style={{ fontSize: 'var(--font-xl)' }}>Field Mapping</h2>
                  {file && <p style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>{file.name} · {csvData.length} rows</p>}
                </div>
                <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }} aria-live="polite">{Object.values(mapping).filter(Boolean).length} of {systemFields.length} mapped</div>
              </div>
              
              <div style={{ maxHeight: '400px', overflowY: 'auto', paddingRight: '12px', marginBottom: '32px' }}>
                {systemFields.map(field => (
                  <div key={field.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', alignItems: 'center', gap: '8px 16px', padding: '16px 0', borderBottom: '1px solid var(--border-color)' }}>
                    <div>
                      <label htmlFor={`map-${field.id}`} style={{ display: 'block', fontWeight: '700', fontSize: '14px', marginBottom: '2px' }}>{field.label}</label>
                      <div id={`map-${field.id}-hint`} style={{ fontSize: 'var(--font-xs)', color: field.required && !mapping[field.id] ? 'var(--danger-text)' : 'var(--text-secondary)' }}>{field.required ? 'Required' : 'Optional'}</div>
                    </div>
                    <select
                      id={`map-${field.id}`}
                      aria-describedby={`map-${field.id}-hint`}
                      aria-required={field.required || undefined}
                      aria-invalid={field.required && !mapping[field.id] ? true : undefined}
                      className="glass-input"
                      value={mapping[field.id] || ''}
                      onChange={(e) => handleMappingChange(field.id, e.target.value)}
                      style={{ borderColor: field.required && !mapping[field.id] ? 'var(--danger-text)' : undefined }}
                    >
                      <option value="">-- Ignore this column --</option>
                      {headers.map(h => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              
              <div style={{ marginTop: 'auto', display: 'flex', gap: '12px' }}>
                <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setCurrentStep(0)}>Back</button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={systemFields.some(f => f.required && !mapping[f.id])}
                  style={{ flex: 2 }}
                  onClick={() => setCurrentStep(2)}
                >
                  Verify Mapping Results
                </button>
              </div>
            </motion.div>
          )}

          {currentStep === 2 && (
            <motion.div key="s2" initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ width: '100%' }}>
               <h2 style={{ fontSize: 'var(--font-xl)', marginBottom: '24px' }}>Mapping Preview (First 3 Rows)</h2>
               <div className="table-container" style={{ marginBottom: '32px' }}>
                <table className="data-table" style={{ fontSize: '12px' }}>
                  <thead>
                    <tr>
                      {Object.keys(mapping).filter(k => mapping[k]).map(k => (
                        <th key={k}>{systemFields.find(sf => sf.id === k)?.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {getMappedPreview().map((row, i) => (
                      <tr key={i}>
                        {Object.keys(mapping).filter(k => mapping[k]).map(k => (
                          <td key={k}>{row[k]}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
               </div>
               <div style={{ display: 'flex', gap: '16px' }}>
                <button type="button" className="btn-secondary" style={{ flex: 1 }} onClick={() => setCurrentStep(1)}>Revise Mapping</button>
                <button type="button" className="btn-primary" style={{ flex: 2 }} onClick={() => setCurrentStep(3)}>Duplicate Control</button>
               </div>
            </motion.div>
          )}

          {currentStep === 3 && (
            <motion.div key="s3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} style={{ width: '100%', textAlign: 'center' }}>
               <AlertTriangle size={48} color="var(--accent-primary)" aria-hidden="true" style={{ marginBottom: '24px' }} />
               <h2 id="dup-strategy-heading" style={{ marginBottom: '12px' }}>Duplicate Resolution Strategy</h2>
               <p style={{ color: 'var(--text-secondary)', marginBottom: '32px', fontWeight: 'bold' }}>
                 {csvData.length} leads detected and ready for processing.
               </p>

               <div role="radiogroup" aria-labelledby="dup-strategy-heading" className="grid-equal" style={{ gap: '20px', marginBottom: '40px' }}>
                {[
                  { value: 'skip', title: 'Skip Existing', desc: 'Identify duplicates by mobile number or email and skip them. Never creates duplicate mobile numbers.' },
                  { value: 'overwrite', title: 'Overwrite/Merge', desc: 'Update existing records matched by mobile number or email with data from this file.' },
                ].map(opt => {
                  const selected = duplicateStrategy === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className="file-trigger"
                      style={{
                        display: 'block',
                        padding: '24px',
                        borderRadius: 'var(--radius-lg)',
                        border: `2px solid ${selected ? 'var(--accent-primary)' : 'var(--border-color)'}`,
                        cursor: 'pointer',
                        textAlign: 'left',
                        background: selected ? 'var(--accent-soft)' : 'transparent'
                      }}
                    >
                      <input
                        type="radio"
                        name="duplicate-strategy"
                        value={opt.value}
                        checked={selected}
                        onChange={() => setDuplicateStrategy(opt.value)}
                        className="sr-only"
                      />
                      <span style={{ marginBottom: '8px', display: 'flex', justifyContent: 'space-between', fontWeight: '700' }}>
                        {opt.title} {selected && <Check size={18} aria-hidden="true" />}
                      </span>
                      <span style={{ display: 'block', fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>{opt.desc}</span>
                    </label>
                  );
                })}
               </div>

               <button type="button" className="btn-primary" style={{ width: '100%', padding: '16px' }} onClick={startImport} disabled={loading}>
                 {loading ? 'Importing…' : 'Execute Import Process'}
               </button>
            </motion.div>
          )}

          {currentStep === 4 && (
            <motion.div key="s4" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} style={{ margin: 'auto', textAlign: 'center' }}>
               {loading ? (
                <div role="status" aria-live="polite">
                  <div className="loader" style={{ margin: '0 auto 24px' }}></div>
                  <h2>Processing Batch Data...</h2>
                  <p style={{ color: 'var(--text-secondary)' }}>Please keep this page open until the import finishes.</p>
                </div>
               ) : importFailed ? (
                <div role="alert">
                  <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'var(--danger-soft)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 24px', color: 'var(--danger-text)' }}>
                    <AlertCircle size={40} aria-hidden="true" />
                  </div>
                  <h2 style={{ marginBottom: '12px' }}>Import Failed</h2>
                  <p style={{ color: 'var(--text-secondary)', marginBottom: '24px' }}>
                    {importStatus.errors?.[0]?.message || 'No leads were imported.'} Your file and mapping are kept so you can try again.
                  </p>
                  <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                    <button type="button" className="btn-secondary" onClick={() => setCurrentStep(3)}>Back</button>
                    <button type="button" className="btn-primary" onClick={startImport}>Retry Import</button>
                  </div>
                </div>
               ) : (
                <>
                  <div style={{ width: '80px', height: '80px', borderRadius: '50%', background: 'var(--success-text)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 24px', color: '#ffffff' }}>
                    <CheckCircle2 size={40} aria-hidden="true" />
                  </div>
                  <h2 style={{ marginBottom: '12px' }}>Batch Import Complete</h2>
                  <div style={{ display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: '24px 32px', marginBottom: '40px' }}>
                    <div>
                      <div style={{ fontSize: '24px', fontWeight: '800', color: 'var(--success-text)' }}>{importStatus.completed}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Created</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '24px', fontWeight: '800', color: 'var(--accent-primary)' }}>{importStatus.updated || 0}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Updated</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '24px', fontWeight: '800' }}>{importStatus.skipped}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Skipped</div>
                    </div>
                    <div>
                      <div style={{ fontSize: '24px', fontWeight: '800', color: importStatus.error_count > 0 ? 'var(--danger-text)' : 'inherit' }}>{importStatus.error_count}</div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>Errors</div>
                    </div>
                  </div>

                  {importStatus.errors && importStatus.errors.length > 0 && (
                    <div style={{ textAlign: 'left', background: 'var(--danger-soft)', padding: '16px', borderRadius: '12px', marginBottom: '24px', maxHeight: '180px', overflowY: 'auto' }}>
                      <h3 style={{ fontSize: 'var(--font-sm)', color: 'var(--danger-text)', marginBottom: '8px' }}>Error details</h3>
                      {importStatus.errors.slice(0, 5).map((err, i) => (
                        <div key={i} style={{ fontSize: 'var(--font-xs)', marginBottom: '4px', wordBreak: 'break-word' }}>
                          {err.row != null ? `Row ${err.row}: ` : ''}{err.message || JSON.stringify(err.errors ?? err)}
                        </div>
                      ))}
                      {importStatus.errors.length > 5 && <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)' }}>...and {importStatus.errors.length - 5} more errors</div>}
                    </div>
                  )}

                  <button type="button" className="btn-primary" style={{ padding: '14px 48px' }} onClick={() => navigate('/leads')}>View Imported Data</button>
                </>
               )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

export default ImportLeads;
