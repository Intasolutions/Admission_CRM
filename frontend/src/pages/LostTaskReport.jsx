import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { 
  Archive, 
  CheckCircle2, 
  Trash2, 
  Clock, 
  User, 
  Mail, 
  Phone,
  BarChart3,
  Calendar,
  AlertCircle,
  UserCheck
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';

// Users who may work closed (Lost / Next intake) leads, based on their effective permissions
const canWorkClosed = (u) => Array.isArray(u?.effective_permissions) && u.effective_permissions.includes('leads.view_closed');

const LostTaskReport = () => {
  const navigate = useNavigate();
  const { can } = useAuth();
  // Bulk re-assignment of closed leads needs bulk actions + assign rights
  const canBulkAssign = can('leads.bulk_actions') && can('leads.assign');
  const [activeTab, setActiveTab] = useState('leads');
  const [lostLeads, setLostLeads] = useState([]);
  const [completedTasks, setCompletedTasks] = useState([]);
  const [users, setUsers] = useState([]);
  const [selectedLeads, setSelectedLeads] = useState([]);
  const [targetUserId, setTargetUserId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState({ lostValue: 0, completedCount: 0 });

  const fetchData = async () => {
    setLoading(true);
    try {
      if (activeTab === 'leads') {
        const [leadsRes, usersRes] = await Promise.all([
          api.get('leads/?archived=true&no_pagination=true'),
          // The assignee list is only needed (and only allowed) for users who can bulk-assign
          canBulkAssign ? api.get('users/') : Promise.resolve({ data: [] })
        ]);
        const data = Array.isArray(leadsRes.data) ? leadsRes.data : (leadsRes.data?.results || []);
        setLostLeads(data);
        setUsers(Array.isArray(usersRes.data) ? usersRes.data : (usersRes.data?.results || []));
        const totalValue = data.reduce((sum, l) => sum + parseFloat(l.deal_value || 0), 0);
        setStats(prev => ({ ...prev, lostValue: totalValue }));
      } else {
        const res = await api.get('internal-tasks/?only_completed=true&limit=100');
        const data = Array.isArray(res.data) ? res.data : (res.data.results || []);
        setCompletedTasks(data);
        setStats(prev => ({ ...prev, completedCount: data.length }));
      }
    } catch (err) {
      console.error(err);
      toast.error(apiErrorMessage(err, 'Failed to load archive data'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedLeads([]);
    fetchData();
    // fetchData only depends on activeTab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const toggleSelectAll = () => {
    if (selectedLeads.length === lostLeads.length) {
      setSelectedLeads([]);
    } else {
      setSelectedLeads(lostLeads.map(l => l.id));
    }
  };

  const toggleSelectOne = (id) => {
    if (selectedLeads.includes(id)) {
      setSelectedLeads(selectedLeads.filter(sid => sid !== id));
    } else {
      setSelectedLeads([...selectedLeads, id]);
    }
  };

  const handleBulkAssign = async () => {
    if (!targetUserId) {
      toast.error('Please choose an agent to assign.');
      return;
    }
    setAssigning(true);
    try {
      const res = await api.post('leads/bulk_update/', { ids: selectedLeads, assigned_to: targetUserId });
      const updated = res?.data?.updated ?? 0;
      const errors = Array.isArray(res?.data?.errors) ? res.data.errors : [];
      if (updated > 0) toast.success(`Assigned ${updated} lead${updated === 1 ? '' : 's'}`);
      if (errors.length > 0) {
        toast.error(`${errors.length} lead${errors.length === 1 ? '' : 's'} failed${errors[0]?.error ? `: ${errors[0].error}` : ''}`);
      }
      if (updated === 0 && errors.length === 0) toast('No leads were changed');
      setSelectedLeads([]);
      setTargetUserId('');
      fetchData();
    } catch (err) {
      console.error(err);
      const data = err?.response?.data;
      toast.error((data && (data.detail || data.error)) || 'Failed to assign leads.');
    } finally {
      setAssigning(false);
    }
  };

  const renderLeadsTable = () => (
    <div>
      {/* Bulk Action Bar (outside the horizontally scrolling table so it stays visible) */}
      <AnimatePresence>
        {canBulkAssign && selectedLeads.length > 0 && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            style={{
              padding: '12px 20px',
              background: '#eff6ff',
              borderBottom: '1px solid #bfdbfe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: '700', color: '#1e40af' }}>
              <UserCheck size={18} />
              <span>{selectedLeads.length} lead{selectedLeads.length > 1 ? 's' : ''} selected</span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <select
                aria-label="Assign selected leads to"
                value={targetUserId}
                onChange={e => setTargetUserId(e.target.value)}
                style={{
                  minHeight: '40px',
                  maxWidth: '100%',
                  padding: '0 12px',
                  borderRadius: '8px',
                  border: '1px solid #cbd5e1',
                  background: 'white',
                  fontSize: '13px',
                  fontWeight: '600',
                  color: '#0f172a',
                  outline: 'none'
                }}
              >
                <option value="">Select Assignee...</option>
                {users.map(u => {
                  const isLst = canWorkClosed(u);
                  return (
                    <option key={u.id} value={u.id}>
                      {u.username}{isLst ? ' ⭐ (works closed leads)' : ''}
                    </option>
                  );
                })}
              </select>

              <button
                onClick={handleBulkAssign}
                disabled={assigning || !targetUserId}
                style={{
                  minHeight: '40px',
                  opacity: (assigning || !targetUserId) ? 0.6 : 1,
                  padding: '0 16px',
                  borderRadius: '8px',
                  background: 'var(--brand-blue, #2563eb)',
                  color: 'white',
                  border: 'none',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: (assigning || !targetUserId) ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}
              >
                {assigning ? 'Assigning...' : 'Assign Selected'}
              </button>

              <button
                onClick={() => setSelectedLeads([])}
                style={{
                  minHeight: '40px',
                  padding: '0 12px',
                  borderRadius: '8px',
                  background: '#f1f5f9',
                  color: '#475569',
                  border: '1px solid #e2e8f0',
                  fontSize: '12px',
                  fontWeight: '600',
                  cursor: 'pointer'
                }}
              >
                Clear
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
      <table className="data-table" style={{ minWidth: '880px' }}>
        <thead>
          <tr>
            {canBulkAssign && (
              <th style={{ width: '40px' }}>
                <input 
                  type="checkbox"
                  aria-label="Select all archived leads"
                  checked={lostLeads.length > 0 && selectedLeads.length === lostLeads.length}
                  onChange={toggleSelectAll}
                  style={{ cursor: 'pointer' }}
                />
              </th>
            )}
            <th>Lead Name</th>
            <th>Contact</th>
            <th>Company</th>
            <th>Assigned To</th>
            <th>Deal Value</th>
            <th>Status</th>
            <th>Archived On</th>
          </tr>
        </thead>
        <tbody>
          {lostLeads.length === 0 ? (
            <tr><td colSpan={canBulkAssign ? 8 : 7} style={{ textAlign: 'center', padding: '40px' }}>No archived leads found.</td></tr>
          ) : lostLeads.map(lead => {
            const isSelected = selectedLeads.includes(lead.id);
            const assignee = users.find(u => u.id === lead.assigned_to);
            const assigneeWorksClosed = canWorkClosed(assignee);
            return (
              <tr key={lead.id} style={{ background: isSelected ? 'rgba(59, 130, 246, 0.05)' : 'transparent' }}>
                {canBulkAssign && (
                  <td>
                    <input 
                      type="checkbox"
                      aria-label={`Select ${lead.name || 'lead'}`}
                      checked={isSelected}
                      onChange={() => toggleSelectOne(lead.id)}
                      style={{ cursor: 'pointer' }}
                    />
                  </td>
                )}
                <td>
                  <button
                    type="button"
                    onClick={() => navigate(`/leads/${lead.id}`)}
                    style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', background: 'none', padding: 0, textAlign: 'left' }}
                  >
                    <div style={{ width: '32px', height: '32px', background: 'var(--bg-tertiary)', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <User size={16} />
                    </div>
                    <span style={{ fontWeight: '600', color: 'var(--brand-blue, #2563eb)' }}>{lead.name}</span>
                  </button>
                </td>
                <td style={{ fontSize: '13px' }}>
                  {/* Masked values (contact_masked) are shown as-is; no contact actions here */}
                  <div style={{ overflowWrap: 'anywhere' }} title={lead.contact_masked ? 'Contact details hidden' : undefined}>{lead.email || '—'}</div>
                  <div style={{ opacity: 0.7 }}>{lead.phone || '—'}</div>
                </td>
                <td>{lead.company || '-'}</td>
                <td>
                  {lead.assigned_to_name ? (
                    <span style={{ 
                      padding: '3px 8px', 
                      background: assigneeWorksClosed ? '#eff6ff' : '#f1f5f9',
                      color: assigneeWorksClosed ? '#1d4ed8' : '#334155',
                      border: assigneeWorksClosed ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
                      borderRadius: '6px', 
                      fontSize: '11px', 
                      fontWeight: '700' 
                    }}>
                      {lead.assigned_to_name}
                      {assigneeWorksClosed && ' ⭐'}
                    </span>
                  ) : (
                    <span style={{ fontSize: '11px', color: '#94a3b8', fontStyle: 'italic' }}>Unassigned</span>
                  )}
                </td>
                <td style={{ fontWeight: '700' }}>₹{parseFloat(lead.deal_value || 0).toLocaleString('en-IN')}</td>
                <td>
                  <span style={{ padding: '4px 12px', background: 'rgba(239, 68, 68, 0.1)', color: '#dc2626', borderRadius: '20px', fontSize: '11px', fontWeight: '700', whiteSpace: 'nowrap' }}>
                    {(lead.stage_name || 'LOST').toUpperCase()}
                  </span>
                </td>
                <td style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>
                  {new Date(lead.updated_at).toLocaleDateString()}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );

  const renderTasksTable = () => (
    <div className="table-container" style={{ border: 'none', borderRadius: 0, boxShadow: 'none' }}>
      <table className="data-table" style={{ minWidth: '640px' }}>
        <thead>
          <tr>
            <th>Task Title</th>
            <th>Assignee</th>
            <th>Category</th>
            <th>Completed At</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {completedTasks.length === 0 ? (
            <tr><td colSpan="5" style={{ textAlign: 'center', padding: '40px' }}>No completed tasks found.</td></tr>
          ) : completedTasks.map(task => (
            <tr key={task.id}>
              <td>
                <div style={{ fontWeight: '600' }}>{task.title}</div>
                <div style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>{task.description?.substring(0, 50)}...</div>
              </td>
              <td>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                   <div style={{ width: '24px', height: '24px', background: 'var(--brand-blue)', color: 'white', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '10px' }}>
                     {task.assigned_to_name?.charAt(0)}
                   </div>
                   <span>{task.assigned_to_name}</span>
                </div>
              </td>
              <td style={{ textTransform: 'capitalize' }}>{task.category}</td>
              <td style={{ fontSize: '12px' }}>{task.completed_at ? new Date(task.completed_at).toLocaleDateString() : new Date(task.updated_at).toLocaleDateString()}</td>
              <td>
                 <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#047857', fontWeight: '700', fontSize: '11px' }}>
                   <CheckCircle2 size={14} /> COMPLETED
                 </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="page-container" style={{ maxWidth: '1400px', margin: '0 auto' }}>
      <header style={{ marginBottom: '32px' }}>
        <h1 style={{ fontSize: 'clamp(24px, 5vw, 32px)', fontWeight: '800', color: 'var(--brand-blue)', marginBottom: '8px' }}>Archive & Operational Reports</h1>
        <p style={{ color: 'var(--text-secondary)' }}>Centralized view for finalized leads, re-assigning lost opportunities, and closed operational tasks.</p>
      </header>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(250px, 100%), 1fr))', gap: '20px', marginBottom: '32px' }}>
        <div className="glass-card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
             <div style={{ padding: '10px', background: 'rgba(239, 68, 68, 0.1)', borderRadius: '12px', color: '#ef4444' }}><Archive size={24} /></div>
             <span style={{ fontWeight: '700', color: 'var(--text-secondary)' }}>Lost Deal Volume</span>
          </div>
          <div style={{ fontSize: '28px', fontWeight: '800' }}>₹{stats.lostValue.toLocaleString('en-IN')}</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '4px' }}>Total value of archived or lost leads</p>
        </div>
        <div className="glass-card" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
             <div style={{ padding: '10px', background: 'rgba(34, 197, 94, 0.1)', borderRadius: '12px', color: 'var(--success)' }}><CheckCircle2 size={24} /></div>
             <span style={{ fontWeight: '700', color: 'var(--text-secondary)' }}>Completed Tasks</span>
          </div>
          <div style={{ fontSize: '28px', fontWeight: '800' }}>{stats.completedCount}</div>
          <p style={{ fontSize: '12px', color: 'var(--text-tertiary)', marginTop: '4px' }}>Operational tasks successfully closed</p>
        </div>
      </div>

      <div className="glass-card" style={{ padding: '0', overflow: 'hidden' }}>
        <div style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-secondary)' }}>
          <button 
            onClick={() => setActiveTab('leads')}
            aria-pressed={activeTab === 'leads'}
            style={{ 
              padding: '16px 24px', 
              background: activeTab === 'leads' ? 'white' : 'transparent',
              border: 'none',
              borderBottom: activeTab === 'leads' ? '2px solid var(--brand-blue)' : 'none',
              fontWeight: '700',
              cursor: 'pointer',
              color: activeTab === 'leads' ? 'var(--brand-blue)' : 'var(--text-secondary)'
            }}
          >
            Lost Leads
          </button>
          <button 
            onClick={() => setActiveTab('tasks')}
            aria-pressed={activeTab === 'tasks'}
            style={{ 
              padding: '16px 24px', 
              background: activeTab === 'tasks' ? 'white' : 'transparent',
              border: 'none',
              borderBottom: activeTab === 'tasks' ? '2px solid var(--brand-blue)' : 'none',
              fontWeight: '700',
              cursor: 'pointer',
              color: activeTab === 'tasks' ? 'var(--brand-blue)' : 'var(--text-secondary)'
            }}
          >
            Completed Tasks
          </button>
        </div>

        <div style={{ padding: '0' }}>
          {loading ? (
            <div style={{ padding: '100px', textAlign: 'center' }}>Loading archive data...</div>
          ) : activeTab === 'leads' ? renderLeadsTable() : renderTasksTable()}
        </div>
      </div>
    </div>
  );
};

export default LostTaskReport;
