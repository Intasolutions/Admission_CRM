import React, { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { Check } from 'lucide-react';
import { studentApi } from '../../api/student';
import { apiErrorMessage } from '../../api/errors';

const COLORS = { done: '#16a34a', current: '#2563eb', upcoming: '#cbd5e1' };

// Seven steps, top to bottom, so it reads well on a phone.
const Steps = ({ tracker }) => (
  <ol aria-label="Your admission journey" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 10 }}>
    {tracker.steps.map((s, i) => (
      <li key={s.name} data-state={s.state} aria-current={s.state === 'current' ? 'step' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: '50%', background: COLORS[s.state], color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, flex: '0 0 auto' }}>
          {s.state === 'done' ? <Check size={16} /> : i + 1}
        </span>
        <span style={{ fontWeight: s.state === 'current' ? 800 : 500, color: s.state === 'upcoming' ? 'var(--text-secondary)' : 'inherit' }}>
          {s.name}
          <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>{` — ${{ done: 'done', current: 'in progress', upcoming: 'not started yet' }[s.state]}`}</span>
        </span>
      </li>
    ))}
  </ol>
);

const StudentHome = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    studentApi.me().then(setData).catch((err) => setError(apiErrorMessage(err, 'Could not load your journey')));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p role="status">Loading…</p>;
  const t = data.tracker;
  return (
    <>
      <h1 style={{ marginBottom: 4 }}>Hello, {data.name}</h1>
      {data.course && <p style={{ color: 'var(--text-secondary)', marginTop: 0 }}>{data.course.name}{data.course.college ? ` · ${data.course.college}` : ''}</p>}

      {t.completed && <div role="status" className="glass-card" style={{ padding: 16, marginBottom: 16, borderLeft: '4px solid #16a34a' }}><strong>Completed</strong><div>{t.message}</div></div>}
      {t.on_hold && <div role="status" className="glass-card" style={{ padding: 16, marginBottom: 16, borderLeft: '4px solid #f59e0b' }}><strong>On hold</strong><div>{t.message}</div></div>}

      {data.pending_action && !t.completed && (
        <section aria-label="What you need to do next" className="glass-card" style={{ padding: 16, marginBottom: 16, borderLeft: '4px solid #2563eb' }}>
          <div className="ui-label">What you need to do next</div>
          <div style={{ fontWeight: 600, whiteSpace: 'pre-wrap' }}>{data.pending_action}</div>
        </section>
      )}

      <section aria-label="Your progress" className="glass-card" style={{ padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Your progress{t.label && !t.on_hold ? <span style={{ fontWeight: 400, color: 'var(--text-secondary)' }}> · {t.label}</span> : null}</h2>
        <Steps tracker={t} />
      </section>

      <section aria-label="Brochures" className="glass-card" style={{ padding: 16 }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Your brochures</h2>
        {data.brochures.length === 0 && <p style={{ margin: 0, color: 'var(--text-secondary)' }}>No brochures yet.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 8 }}>
          {data.brochures.map((b) => (
            <li key={b.id}>
              <button type="button" className="btn-secondary" onClick={() => studentApi.brochure(b).catch((err) => toast.error(apiErrorMessage(err, 'Could not download the brochure')))}>Download: {b.title}</button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
};

export default StudentHome;
