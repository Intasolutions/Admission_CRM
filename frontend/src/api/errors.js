// Turns an axios error from the Django REST API into one readable sentence.
// DRF answers with {detail}, {non_field_errors: [...]}, {field: [...]}, a list, or plain text.
export const apiErrorMessage = (err, fallback = 'Something went wrong') => {
  if (!err?.response) return err?.message ? 'Network error: could not reach the server.' : fallback;
  const data = err.response.data;
  if (!data) return fallback;
  if (typeof data === 'string') return data.length > 300 ? fallback : data;
  if (data instanceof Blob) return fallback; // e.g. a failed file download
  if (Array.isArray(data)) return String(data[0] ?? fallback);
  if (data.detail) return String(data.detail);
  if (data.error) return String(data.error);
  if (Array.isArray(data.non_field_errors) && data.non_field_errors[0]) return String(data.non_field_errors[0]);
  const firstKey = Object.keys(data)[0];
  if (firstKey) {
    const val = data[firstKey];
    const msg = Array.isArray(val) ? val[0] : val;
    if (typeof msg === 'string' && msg) {
      return ['file', 'lead'].includes(firstKey) ? msg : `${firstKey.replace(/_/g, ' ')}: ${msg}`;
    }
  }
  return fallback;
};
