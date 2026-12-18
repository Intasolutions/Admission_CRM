// The type of a lead's file. The values are the server's `LeadDocument.category` choices; the labels are what people read.
// 10th / 12th certificates are only offered (and shown) to people who may see certificates.
export const DOCUMENT_TYPES = [
  { value: 'proof', label: 'Proof (screenshot, receipt, slip)' },
  { value: 'offer_letter', label: 'Offer letter' },
  { value: 'fee_receipt', label: 'Fee receipt' },
  { value: 'cert_10th', label: '10th certificate', certificate: true },
  { value: 'cert_12th', label: '12th certificate', certificate: true },
  { value: 'other', label: 'Other' },
];

const LABELS = { ...Object.fromEntries(DOCUMENT_TYPES.map((t) => [t.value, t.label])), call_recording: 'Call recording' };

export const documentTypeLabel = (value) => LABELS[value] || 'Other';
