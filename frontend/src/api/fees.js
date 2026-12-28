import api from './client';

export const PAYMENT_MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank transfer'], ['cheque', 'Cheque']];

// Fetched through `api` so the sign-in header is sent, then opened as a printable page
export const openReceipt = async (id) => {
  const res = await api.get(`payments/${id}/receipt/`, { responseType: 'blob' });
  const url = URL.createObjectURL(new Blob([res.data], { type: 'text/html' }));
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
