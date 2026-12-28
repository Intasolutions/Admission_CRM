import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';

const heading = { fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', fontWeight: 700, margin: '0 0 12px' };

// The application form of this enquiry: the private link to send, and what was answered
const EnquiryPanel = ({ leadId, canMake }) => {
  const [data, setData] = useState(null);
  const load = useCallback(() => { api.get(`leads/${leadId}/application/`).then((r) => setData(r.data)).catch(() => setData(null)); }, [leadId]);
  useEffect(load, [load]);
  if (!data) return null;

  const make = async () => {
    try {
      setData((await api.post(`leads/${leadId}/application/`, {})).data);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not make the link'));
    }
  };
  const copy = () => navigator.clipboard.writeText(data.link).then(() => toast.success('Link copied'), () => toast.error('Could not copy'));

  return (
    <div className="glass-card" style={{ padding: 24 }}>
      <h3 style={heading}>Application form</h3>
      {data.submitted_at ? (
        <>
          <p style={{ fontSize: 13 }}>Filled in by {data.filled_by}.</p>
          <dl style={{ fontSize: 13, margin: 0 }}>
            {data.questions.filter((q) => data.answers[q.key]).map((q) => (
              <React.Fragment key={q.key}><dt style={{ fontWeight: 700 }}>{q.label}</dt><dd style={{ margin: '0 0 8px', overflowWrap: 'anywhere' }}>{data.answers[q.key]}</dd></React.Fragment>
            ))}
          </dl>
        </>
      ) : (
        <>
          <p style={{ fontSize: 13 }}>Not filled in yet.</p>
          {data.exists ? (
            <>
              <p style={{ fontSize: 12, overflowWrap: 'anywhere' }}><a href={data.link} target="_blank" rel="noreferrer">{data.link}</a></p>
              <button type="button" className="btn-secondary" onClick={copy}>Copy link</button>
            </>
          ) : canMake && <button type="button" className="btn-secondary" onClick={make}>Make a link</button>}
        </>
      )}
    </div>
  );
};

export default EnquiryPanel;
