import React, { useState } from 'react';
import { GraduationCap } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';
import Dialog from './ui/Dialog';

const label = { display: 'block', marginBottom: 6, fontSize: 13, fontWeight: 600 };

// Phase 6 on the lead page: the student's login, the "what to do next" note they see,
// and the proof-backed "classes started" step that ends the journey.
const StudentPanel = ({ lead, stageKind, onChanged }) => {
  const { can } = useAuth();
  const canLogin = can('students.manage');
  const canNote = can('leads.edit');
  const canConfirm = can('students.confirm_class_start');
  const [note, setNote] = useState(lead.pending_action_note || '');
  const [savingNote, setSavingNote] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const [classOpen, setClassOpen] = useState(false);
  const [proof, setProof] = useState(null);
  const [classNote, setClassNote] = useState('');
  const [confirming, setConfirming] = useState(false);

  if (!canLogin && !canNote && !canConfirm) return null;
  const finished = stageKind === 'closed';

  const saveNote = async () => {
    setSavingNote(true);
    try {
      await api.patch(`leads/${lead.id}/`, { pending_action_note: note });
      toast.success('Saved. The student sees this on their page.');
      onChanged();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not save')); } finally { setSavingNote(false); }
  };

  const createLogin = async (e) => {
    e.preventDefault();
    setCreating(true);
    try {
      const r = await api.post(`leads/${lead.id}/create_student_login/`, password ? { password } : {});
      setLoginOpen(false); setPassword(''); setCreated(r.data); onChanged();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not create the login')); } finally { setCreating(false); }
  };

  const confirmClass = async (e) => {
    e.preventDefault();
    if (!proof) { toast.error('Attach proof that classes have started.'); return; }
    const body = new FormData();
    body.append('evidence', proof);
    if (classNote.trim()) body.append('note', classNote.trim());
    setConfirming(true);
    try {
      await api.post(`leads/${lead.id}/confirm_class_start/`, body);
      toast.success('Classes started. The admission is complete.');
      setClassOpen(false); setProof(null); setClassNote(''); onChanged();
    } catch (err) { toast.error(apiErrorMessage(err, 'Could not confirm')); } finally { setConfirming(false); }
  };

  return (
    <section className="glass-card" aria-label="Student portal" style={{ padding: 24 }}>
      <h3 style={{ fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-secondary)', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
        <GraduationCap size={16} color="var(--brand-blue)" aria-hidden="true" /> Student portal
      </h3>

      <div style={{ marginBottom: 16 }}>
        {lead.has_student_login
          ? <p style={{ margin: 0 }}>Student login is active. Username: <strong>{lead.phone}</strong></p>
          : (canLogin
            ? <button type="button" className="btn-secondary" onClick={() => setLoginOpen(true)}>Create student login</button>
            : <p style={{ margin: 0, color: 'var(--text-secondary)' }}>No student login yet.</p>)}
      </div>

      {canNote && (
        <div style={{ marginBottom: 16 }}>
          <label htmlFor="pending-action-note" style={label}>Pending action for the student</label>
          <textarea id="pending-action-note" className="glass-input" rows={3} maxLength={1000} placeholder="E.g. Please upload your marksheet by Friday" value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className="btn-secondary" style={{ marginTop: 8 }} disabled={savingNote || note === (lead.pending_action_note || '')} onClick={saveNote}>{savingNote ? 'Saving…' : 'Save note'}</button>
        </div>
      )}

      {finished && <p role="status" style={{ margin: 0, fontWeight: 600, color: '#16a34a' }}>Classes started. This admission is complete.</p>}
      {!finished && canConfirm && stageKind === 'won' && (
        <button type="button" className="btn-primary" onClick={() => setClassOpen(true)}>Confirm classes started</button>
      )}

      <Dialog open={loginOpen} onClose={() => !creating && setLoginOpen(false)} title="Create student login" maxWidth={440}
        footer={(<>
          <button type="button" className="btn-secondary" onClick={() => setLoginOpen(false)} disabled={creating}>Cancel</button>
          <button type="submit" form="student-login-form" className="btn-primary" disabled={creating}>{creating ? 'Creating…' : 'Create login'}</button>
        </>)}>
        <form id="student-login-form" onSubmit={createLogin}>
          <p style={{ marginTop: 0 }}>The student signs in with their phone number: <strong>{lead.phone}</strong>.</p>
          <label htmlFor="student-password" style={label}>Password (leave empty to generate one)</label>
          <input id="student-password" type="text" className="glass-input" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        </form>
      </Dialog>

      <Dialog open={Boolean(created)} onClose={() => setCreated(null)} title="Student login created" maxWidth={440}
        footer={<button type="button" className="btn-primary" onClick={() => setCreated(null)}>Done</button>}>
        <p style={{ marginTop: 0 }}>Username: <strong>{created?.username}</strong></p>
        {created?.generated
          ? <p>Password: <strong data-testid="generated-password">{created.password}</strong><br /><span style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Copy it now. It is shown only once.</span></p>
          : <p>The password you entered is set.</p>}
      </Dialog>

      <Dialog open={classOpen} onClose={() => !confirming && setClassOpen(false)} title="Confirm classes started" maxWidth={460}
        footer={(<>
          <button type="button" className="btn-secondary" onClick={() => setClassOpen(false)} disabled={confirming}>Cancel</button>
          <button type="submit" form="class-start-form" className="btn-primary" disabled={confirming}>{confirming ? 'Saving…' : 'Confirm and close admission'}</button>
        </>)}>
        <form id="class-start-form" onSubmit={confirmClass}>
          <p style={{ marginTop: 0 }}>This completes the admission and locks the lead for everyone except Admin. Proof is required.</p>
          <label htmlFor="class-proof" style={label}>Proof (PDF, JPG or PNG)</label>
          <input id="class-proof" type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setProof(e.target.files?.[0] || null)} />
          <label htmlFor="class-note" style={{ ...label, marginTop: 12 }}>Note (optional)</label>
          <input id="class-note" type="text" className="glass-input" value={classNote} onChange={(e) => setClassNote(e.target.value)} />
        </form>
      </Dialog>
    </section>
  );
};

export default StudentPanel;
