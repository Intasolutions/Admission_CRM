import React from 'react';
import { FIELD_TYPE_LABELS, pipelineLabel } from '../../api/pipelines';
import { optionsFromText } from './fieldFormState';

const labelStyle = { display: 'block', fontSize: '13px', fontWeight: '600', marginBottom: '6px' };
const hintStyle = { fontSize: '12px', color: 'var(--text-secondary)', marginTop: '4px', lineHeight: 1.4 };
const TYPE_ORDER = ['text', 'textarea', 'number', 'currency', 'date', 'dropdown', 'checkbox', 'email', 'phone'];

// The default value, typed to match the field
const DefaultValueInput = ({ id, form, setField }) => {
  const options = optionsFromText(form.optionsText);
  const common = { id, className: 'glass-input', value: form.default_value, onChange: (e) => setField('default_value', e.target.value) };
  if (form.field_type === 'dropdown') {
    return (
      <select {...common}>
        <option value="">No default</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  }
  if (form.field_type === 'checkbox') {
    return (
      <select {...common}>
        <option value="">No default</option>
        <option value="true">Ticked (yes)</option>
        <option value="false">Not ticked (no)</option>
      </select>
    );
  }
  const type = { number: 'number', currency: 'number', date: 'date', email: 'email', phone: 'tel' }[form.field_type] || 'text';
  return <input {...common} type={type} step={form.field_type === 'currency' ? '0.01' : undefined} />;
};

/**
 * The form for one field of the library (used by Settings > Custom Fields and by the Fields tab of a pipeline).
 *  mode 'library':  label, type, choices, help, default, unique, "All pipelines / only some pipelines" (+ "required" for All pipelines).
 *  mode 'pipeline': the same without the pipeline chooser, but with "Is it required?" for the pipeline it is created in.
 * `typeLocked`: leads already hold values, so the type cannot change.
 */
const FieldForm = ({ form, setForm, mode, pipelines = [], stages = [], typeLocked = false, idPrefix = 'field' }) => {
  const setField = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));
  const togglePipeline = (id) => setForm((prev) => ({
    ...prev,
    pipelineIds: prev.pipelineIds.includes(id) ? prev.pipelineIds.filter((x) => x !== id) : [...prev.pipelineIds, id],
  }));
  const optionCount = optionsFromText(form.optionsText).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <div>
        <label htmlFor={`${idPrefix}-label`} style={labelStyle}>Field name (what staff see on the form)</label>
        <input
          id={`${idPrefix}-label`}
          required
          className="glass-input"
          placeholder="e.g. NEET score"
          value={form.label}
          onChange={(e) => setField('label', e.target.value)}
        />
      </div>

      <div>
        <label htmlFor={`${idPrefix}-type`} style={labelStyle}>What kind of answer is it?</label>
        <select id={`${idPrefix}-type`} className="glass-input" value={form.field_type} disabled={typeLocked} onChange={(e) => setField('field_type', e.target.value)}>
          {TYPE_ORDER.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABELS[t]}</option>)}
        </select>
        {typeLocked && <p style={hintStyle}>Leads already have answers for this field, so its kind cannot change. To use another kind, archive it and add a new field.</p>}
      </div>

      {form.field_type === 'dropdown' && (
        <div>
          <label htmlFor={`${idPrefix}-options`} style={labelStyle}>Choices (one on each line)</label>
          <textarea
            id={`${idPrefix}-options`}
            className="glass-input"
            rows={5}
            placeholder={'Small\nMedium\nLarge'}
            style={{ resize: 'vertical' }}
            value={form.optionsText}
            onChange={(e) => setField('optionsText', e.target.value)}
          />
          <p style={hintStyle}>{optionCount === 0 ? 'Add at least one choice.' : `${optionCount} choice${optionCount === 1 ? '' : 's'}.`}</p>
        </div>
      )}

      <div>
        <label htmlFor={`${idPrefix}-help`} style={labelStyle}>Help text (optional, shown under the field)</label>
        <input id={`${idPrefix}-help`} className="glass-input" placeholder="e.g. Marks out of 720" value={form.help_text} onChange={(e) => setField('help_text', e.target.value)} />
      </div>

      <div>
        <label htmlFor={`${idPrefix}-default`} style={labelStyle}>Starting answer (optional)</label>
        <DefaultValueInput id={`${idPrefix}-default`} form={form} setField={setField} />
        <p style={hintStyle}>Filled in for you on a new lead; staff can change it.</p>
      </div>

      <label htmlFor={`${idPrefix}-unique`} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
        <input id={`${idPrefix}-unique`} type="checkbox" checked={form.unique} onChange={(e) => setField('unique', e.target.checked)} style={{ width: '18px', height: '18px' }} />
        No two leads may have the same answer
      </label>

      {mode === 'library' && (
        <fieldset style={{ border: '1px solid var(--border-color)', borderRadius: '12px', padding: '12px 16px', minWidth: 0 }}>
          <legend style={{ fontSize: '13px', fontWeight: '700', padding: '0 6px' }}>Where is this field used?</legend>
          <div role="radiogroup" aria-label="Where is this field used?" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input type="radio" name={`${idPrefix}-scope`} checked={form.all_pipelines} onChange={() => setField('all_pipelines', true)} />
              All pipelines
            </label>
            <label style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '14px' }}>
              <input type="radio" name={`${idPrefix}-scope`} checked={!form.all_pipelines} onChange={() => setField('all_pipelines', false)} />
              Only some pipelines
            </label>
          </div>

          {form.all_pipelines ? (
            <label htmlFor={`${idPrefix}-required`} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: '600', marginTop: '12px', cursor: 'pointer' }}>
              <input id={`${idPrefix}-required`} type="checkbox" checked={form.required} onChange={(e) => setField('required', e.target.checked)} style={{ width: '18px', height: '18px' }} />
              Must be filled in on every lead
            </label>
          ) : (
            <div style={{ marginTop: '12px' }}>
              <p style={{ ...hintStyle, marginTop: 0, marginBottom: '8px' }}>
                Choose the pipelines that use this field. Whether it is required is set separately for each pipeline (Settings &gt; Pipelines &gt; Fields).
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {pipelines.map((p) => (
                  <label key={p.id} className="rbac-chip" style={{ cursor: 'pointer' }}>
                    <input type="checkbox" checked={form.pipelineIds.includes(p.id)} onChange={() => togglePipeline(p.id)} /> {pipelineLabel(p)}
                  </label>
                ))}
              </div>
              {form.pipelineIds.length === 0 && <p style={hintStyle}>No pipeline chosen yet, so this field will not appear on any form.</p>}
            </div>
          )}
        </fieldset>
      )}

      {mode === 'pipeline' && (
        <div>
          <label htmlFor={`${idPrefix}-required-mode`} style={labelStyle}>Is it required in this pipeline?</label>
          <select id={`${idPrefix}-required-mode`} className="glass-input" value={form.requiredMode} onChange={(e) => setField('requiredMode', e.target.value)}>
            <option value="optional">No, it is optional</option>
            <option value="always">Yes, always</option>
            {stages.map((s) => <option key={s.id} value={s.id}>Yes, from the stage &ldquo;{s.name}&rdquo;</option>)}
          </select>
        </div>
      )}
    </div>
  );
};

export default FieldForm;
