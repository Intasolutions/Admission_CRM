// Plain helpers for the field form (FieldForm.jsx): its starting state and how it turns into what the API wants.

export const EMPTY_FIELD_FORM = {
  label: '',
  field_type: 'text',
  optionsText: '',
  help_text: '',
  default_value: '',
  unique: false,
  all_pipelines: true,
  required: false,
  pipelineIds: [],
  requiredMode: 'optional',   // pipeline form only: 'optional' | 'always' | a stage id
};

/** The dropdown choices typed one per line, as a clean list (empty lines and repeats are dropped). */
export const optionsFromText = (text) => {
  const seen = new Set();
  return String(text || '').split(/\r?\n/).map((o) => o.trim()).filter((o) => {
    if (!o || seen.has(o.toLowerCase())) return false;
    seen.add(o.toLowerCase());
    return true;
  });
};

/** A library field (from the API) turned into form state for editing. */
export const formFromField = (field) => ({
  ...EMPTY_FIELD_FORM,
  label: field.label || '',
  field_type: field.field_type || 'text',
  optionsText: (field.options || []).join('\n'),
  help_text: field.help_text || '',
  default_value: field.default_value || '',
  unique: Boolean(field.unique),
  all_pipelines: field.all_pipelines !== false,
  required: Boolean(field.required),
  pipelineIds: (field.pipelines || []).map((p) => p.id),
});

/** The field itself (what the library stores), from the form state. */
export const fieldBody = (form) => ({
  label: form.label.trim(),
  field_type: form.field_type,
  options: form.field_type === 'dropdown' ? optionsFromText(form.optionsText) : [],
  help_text: form.help_text.trim(),
  default_value: form.default_value,
  unique: form.unique,
});
