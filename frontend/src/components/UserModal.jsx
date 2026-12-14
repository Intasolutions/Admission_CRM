import React, { useState, useEffect } from 'react';
import { Eye, Edit3, Trash2, PlusCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/client';
import Dialog from './ui/Dialog';

const MODULES = [
  { id: 'leads', label: 'Leads Management' },
  { id: 'pipeline', label: 'Sales Pipeline' },
  { id: 'custom_fields', label: 'Custom Fields' },
  { id: 'users', label: 'User & Roles' },
  { id: 'reports', label: 'Dashboard & Reports' },
  { id: 'campaigns', label: 'Marketing Campaigns' },
  { id: 'integrations', label: 'Integrations Hub' }
];

const ACTIONS = [
  { id: 'view', label: 'View', icon: Eye },
  { id: 'create', label: 'Create', icon: PlusCircle },
  { id: 'edit', label: 'Edit', icon: Edit3 },
  { id: 'delete', label: 'Delete', icon: Trash2 }
];

const ROLE_DEFAULTS = {
  admin: {
    leads: { view: true, create: true, edit: true, delete: true },
    pipeline: { view: true, create: true, edit: true, delete: true },
    custom_fields: { view: true, create: true, edit: true, delete: true },
    users: { view: true, create: true, edit: true, delete: true },
    reports: { view: true, create: true, edit: true, delete: true },
    campaigns: { view: true, create: true, edit: true, delete: true },
    integrations: { view: true, create: true, edit: true, delete: true }
  },
  manager: {
    leads: { view: true, create: true, edit: true, delete: false },
    pipeline: { view: true, create: true, edit: true, delete: false },
    custom_fields: { view: true, create: true, edit: true, delete: false },
    users: { view: true, create: false, edit: false, delete: false },
    reports: { view: true, create: true, edit: true, delete: false },
    campaigns: { view: true, create: true, edit: true, delete: false },
    integrations: { view: true, create: false, edit: false, delete: false }
  },
  agent: {
    leads: { view: true, create: true, edit: true, delete: false },
    pipeline: { view: true, create: true, edit: true, delete: false },
    custom_fields: { view: true, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: false, edit: false, delete: false },
    campaigns: { view: true, create: false, edit: false, delete: false },
    integrations: { view: false, create: false, edit: false, delete: false }
  },
  sales: {
    leads: { view: true, create: true, edit: true, delete: true },
    pipeline: { view: true, create: true, edit: true, delete: true },
    custom_fields: { view: true, create: true, edit: true, delete: true },
    users: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: true, edit: true, delete: true },
    campaigns: { view: true, create: true, edit: true, delete: true },
    integrations: { view: true, create: true, edit: true, delete: true }
  },
  developer: {
    leads: { view: true, create: true, edit: true, delete: true },
    pipeline: { view: true, create: true, edit: true, delete: true },
    custom_fields: { view: true, create: true, edit: true, delete: true },
    users: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: true, edit: true, delete: true },
    campaigns: { view: true, create: true, edit: true, delete: true },
    integrations: { view: true, create: true, edit: true, delete: true }
  },
  marketer: {
    leads: { view: true, create: false, edit: false, delete: false },
    pipeline: { view: false, create: false, edit: false, delete: false },
    custom_fields: { view: false, create: false, edit: false, delete: false },
    users: { view: false, create: false, edit: false, delete: false },
    reports: { view: true, create: false, edit: false, delete: false },
    campaigns: { view: true, create: false, edit: false, delete: false },
    integrations: { view: false, create: false, edit: false, delete: false }
  }
};

const UserModal = ({ isOpen, onClose, onRefresh, editingUser = null }) => {
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    password: '',
    role: 'agent',
    is_lst_agent: false,
    permissions: structuredClone(ROLE_DEFAULTS.agent)
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (editingUser) {
      setFormData({
        username: editingUser.username || '',
        email: editingUser.email || '',
        password: '',
        role: editingUser.role || 'agent',
        is_lst_agent: !!editingUser.is_lst_agent,
        permissions: editingUser.permissions || {}
      });
    } else {
      setFormData({
        username: '',
        email: '',
        password: '',
        role: 'agent',
        is_lst_agent: false,
        permissions: structuredClone(ROLE_DEFAULTS.agent)
      });
    }
  }, [editingUser, isOpen]);

  const handleRoleChange = (newRole) => {
    setFormData(prev => ({
      ...prev,
      role: newRole,
      // Only auto-apply defaults for new users to avoid overwriting custom tweaks for existing ones
      permissions: !editingUser ? structuredClone(ROLE_DEFAULTS[newRole] || {}) : prev.permissions
    }));
  };

  const togglePermission = (moduleId, actionId) => {
    // Copy immutably so ROLE_DEFAULTS (shared objects) are never mutated
    setFormData(prev => {
      const currentModule = prev.permissions?.[moduleId] || { view: false, create: false, edit: false, delete: false };
      return {
        ...prev,
        permissions: {
          ...prev.permissions,
          [moduleId]: { ...currentModule, [actionId]: !currentModule[actionId] }
        }
      };
    });
  };

  const handleClose = () => {
    if (loading) return;
    onClose();
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      const payload = { ...formData };
      if (!payload.password) {
        delete payload.password;
      }
      // LST (lost leads) access only applies to sales / agent users
      payload.is_lst_agent = ['sales', 'agent'].includes(payload.role) && !!payload.is_lst_agent;

      if (editingUser) {
        await api.put(`users/${editingUser.id}/`, payload);
        toast.success('User updated');
      } else {
        await api.post('users/', payload);
        toast.success('User created');
      }
      onRefresh();
      onClose();
    } catch (err) {
      console.error(err);
      const data = err?.response?.data;
      let msg = 'Error saving user data.';
      if (data) {
        if (typeof data === 'string') msg = data;
        else if (data.detail) msg = data.detail;
        else {
          const k = Object.keys(data)[0];
          if (k && Array.isArray(data[k]) && data[k][0]) msg = `${k}: ${data[k][0]}`;
        }
      }
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const sectionLabel = { display: 'block', fontSize: '12px', fontWeight: '700', textTransform: 'uppercase', color: 'var(--text-secondary)', marginBottom: '8px' };
  const visuallyHidden = { position: 'absolute', width: '1px', height: '1px', padding: 0, margin: '-1px', overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 };

  return (
    <Dialog
      open={isOpen}
      onClose={handleClose}
      title={editingUser ? 'Edit System User' : 'Register New User'}
      maxWidth={720}
      footer={
        <div style={{ display: 'flex', gap: '12px', width: '100%', flexWrap: 'wrap' }}>
          <button type="button" onClick={handleClose} disabled={loading} className="btn-secondary" style={{ flex: '1 1 120px', minHeight: '48px', justifyContent: 'center' }}>Discard</button>
          <button type="submit" form="user-modal-form" disabled={loading} aria-busy={loading} className="btn-primary" style={{ flex: '2 1 180px', minHeight: '48px', justifyContent: 'center', opacity: loading ? 0.7 : 1, cursor: loading ? 'not-allowed' : 'pointer' }}>
            {loading ? 'Saving Changes...' : editingUser ? 'Update Permissions' : 'Create System User'}
          </button>
        </div>
      }
    >
      <p style={{ color: 'var(--text-secondary)', marginBottom: '24px', fontSize: '14px' }}>Configure access levels and granular permissions.</p>

      <form id="user-modal-form" onSubmit={handleSubmit}>
        <fieldset disabled={loading} style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '20px', marginBottom: '28px' }}>
            <div>
              <span style={sectionLabel}>Identity</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <label htmlFor="um-username" style={visuallyHidden}>Username</label>
                <input
                  id="um-username"
                  required
                  autoComplete="username"
                  placeholder="Username"
                  className="glass-input"
                  value={formData.username}
                  onChange={e => setFormData({ ...formData, username: e.target.value })}
                />
                <label htmlFor="um-email" style={visuallyHidden}>Email address</label>
                <input
                  id="um-email"
                  required
                  type="email"
                  autoComplete="email"
                  placeholder="Email Address"
                  className="glass-input"
                  value={formData.email}
                  onChange={e => setFormData({ ...formData, email: e.target.value })}
                />
              </div>
            </div>
            <div>
              <span style={sectionLabel}>Security & Role</span>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {!editingUser && (
                  <>
                    <label htmlFor="um-password" style={visuallyHidden}>Password</label>
                    <input
                      id="um-password"
                      required
                      type="password"
                      autoComplete="new-password"
                      placeholder="Set Password"
                      className="glass-input"
                      value={formData.password}
                      onChange={e => setFormData({ ...formData, password: e.target.value })}
                    />
                  </>
                )}
                <label htmlFor="um-role" style={visuallyHidden}>Role</label>
                <select
                  id="um-role"
                  className="glass-input"
                  value={formData.role}
                  onChange={e => handleRoleChange(e.target.value)}
                >
                  <option value="admin">Super Admin</option>
                  <option value="manager">Dept Manager</option>
                  <option value="sales">Sales Agent</option>
                  <option value="developer">Developer</option>
                  <option value="agent">General Agent</option>
                  <option value="marketer">Marketer</option>
                </select>
                {['sales', 'agent'].includes(formData.role) && (
                  <label htmlFor="um-lst" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '6px', padding: '8px 10px', cursor: 'pointer' }}>
                    <input
                      id="um-lst"
                      type="checkbox"
                      checked={!!formData.is_lst_agent}
                      onChange={e => setFormData({ ...formData, is_lst_agent: e.target.checked })}
                      style={{ marginTop: '2px', width: '18px', height: '18px', flexShrink: 0 }}
                    />
                    <span>⭐ <strong>Lost Leads (LST) agent</strong> — can see, follow up and revive Lost / Next Intake leads.</span>
                  </label>
                )}
              </div>
            </div>
          </div>

          <div style={{ marginBottom: '8px' }}>
            <span id="um-perm-label" style={{ ...sectionLabel, marginBottom: '12px' }}>Module-Based Permissions</span>

            <div style={{ overflowX: 'auto', border: '1px solid var(--border-color)', borderRadius: '12px', WebkitOverflowScrolling: 'touch' }}>
              <table aria-labelledby="um-perm-label" style={{ width: '100%', minWidth: '440px', borderCollapse: 'collapse' }}>
                <thead style={{ background: 'rgba(0,0,0,0.03)' }}>
                  <tr>
                    <th scope="col" style={{ padding: '12px 16px', textAlign: 'left', fontSize: '12px' }}>Module Name</th>
                    {ACTIONS.map(a => (
                      <th key={a.id} scope="col" style={{ padding: '12px 8px', textAlign: 'center', fontSize: '12px' }}>{a.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {MODULES.map(m => (
                    <tr key={m.id} style={{ borderTop: '1px solid var(--border-color)' }}>
                      <th scope="row" style={{ padding: '8px 16px', fontSize: '14px', fontWeight: '600', textAlign: 'left' }}>{m.label}</th>
                      {ACTIONS.map(a => {
                        const on = !!formData.permissions?.[m.id]?.[a.id];
                        return (
                          <td key={a.id} style={{ padding: '4px 8px', textAlign: 'center' }}>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={on}
                              aria-label={`${a.label} ${m.label}`}
                              onClick={() => togglePermission(m.id, a.id)}
                              style={{ minWidth: '44px', minHeight: '44px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', padding: 0, borderRadius: '8px', cursor: 'pointer' }}
                            >
                              <span aria-hidden="true" style={{
                                width: '36px',
                                height: '20px',
                                borderRadius: '10px',
                                background: on ? '#047857' : '#e2e8f0',
                                border: `1px solid ${on ? '#047857' : '#64748b'}`,
                                position: 'relative',
                                display: 'block',
                                transition: 'background 0.2s ease, border-color 0.2s ease'
                              }}>
                                <span style={{
                                  width: '14px',
                                  height: '14px',
                                  borderRadius: '50%',
                                  background: on ? '#ffffff' : '#64748b',
                                  position: 'absolute',
                                  top: '2px',
                                  left: on ? '18px' : '2px',
                                  transition: 'left 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
                                }} />
                              </span>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </fieldset>
      </form>
    </Dialog>
  );
};

export default UserModal;
