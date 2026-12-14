import React, { useState, useEffect, useCallback } from 'react';
import api from '../api/client';
import { apiErrorMessage } from '../api/errors';
import { useAuth } from '../context/AuthContext';
import {
  CheckCircle2,
  Clock,
  AlertCircle,
  Plus,
  Calendar,
  Flag,
  ClipboardList
} from 'lucide-react';
import { toast } from 'react-hot-toast';
import Dialog from '../components/ui/Dialog';
import { confirmDialog } from '../components/ui/confirm';

// Local calendar date as YYYY-MM-DD (toISOString() would give the UTC date,
// which is "yesterday" for IST users before 05:30).
const todayLocal = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Parse a YYYY-MM-DD string as a local date (new Date('2026-01-05') is UTC midnight).
const formatDueDate = (value, fallback = 'N/A') => {
  if (!value) return fallback;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d.toLocaleDateString();
};

const emptyTask = () => ({
  title: '',
  description: '',
  assigned_to: '',
  priority: 'medium',
  category: 'admin',
  due_date: todayLocal()
});

// Text-safe (>= 4.5:1 on white) colours for labels; light tints are derived from them.
const categories = [
  { value: 'finance', label: 'Finance', color: '#047857' },
  { value: 'hr', label: 'HR', color: '#be185d' },
  { value: 'ops', label: 'Operations', color: '#1d4ed8' },
  { value: 'it', label: 'IT', color: '#4338ca' },
  { value: 'marketing', label: 'Marketing', color: '#b45309' },
  { value: 'legal', label: 'Legal', color: '#dc2626' },
  { value: 'admin', label: 'General Admin', color: '#4b5563' },
];

const priorities = [
  { value: 'low', label: 'Low', color: '#047857' },
  { value: 'medium', label: 'Medium', color: '#1d4ed8' },
  { value: 'high', label: 'High', color: '#b45309' },
  { value: 'critical', label: 'Critical', color: '#dc2626' },
];

const statuses = [
  { value: 'pending', label: 'Pending', icon: Clock, color: '#475569' },
  { value: 'ongoing', label: 'Ongoing', icon: AlertCircle, color: '#1d4ed8' },
  { value: 'completed', label: 'Completed', icon: CheckCircle2, color: '#047857' },
  { value: 'overdue', label: 'Overdue', icon: Flag, color: '#dc2626' },
];

const fieldLabelStyle = { fontSize: 'var(--font-xs)', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' };
const fieldStyle = { display: 'flex', flexDirection: 'column', gap: '6px' };
const avatarStyle = (size) => ({
  width: `${size}px`, height: `${size}px`, borderRadius: size > 24 ? '8px' : '6px',
  background: 'var(--accent-primary)', color: '#ffffff', display: 'flex', alignItems: 'center',
  justifyContent: 'center', fontSize: size > 24 ? '12px' : '10px', fontWeight: '700', flexShrink: 0
});

const InternalTasks = () => {
  const { user: currentUser, can } = useAuth();
  const canViewAll = can('tasks.view_all');
  const canCreate = can('tasks.create');
  const canAssignOthers = can('tasks.assign_others');
  const canEdit = can('tasks.edit');
  const canDailySync = can('tasks.daily_sync');
  const currentUserId = currentUser?.id;
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedTask, setSelectedTask] = useState(null);
  const [isDetailModalOpen, setIsDetailModalOpen] = useState(false);
  const [users, setUsers] = useState([]);
  const [filter, setFilter] = useState({ status: '', category: '', priority: '' });
  const [isMobile, setIsMobile] = useState(window.innerWidth < 1024);
  const [newTask, setNewTask] = useState(emptyTask);
  const [creating, setCreating] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [rollingOver, setRollingOver] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 1024);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const fetchTasks = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (filter.status) params.append('status', filter.status);
      if (filter.priority) params.append('priority', filter.priority);
      if (filter.category) params.append('category', filter.category);

      const response = await api.get(`internal-tasks/?exclude_completed=true&${params.toString()}`);
      const data = Array.isArray(response.data) ? response.data : (response.data.results || []);
      // Without tasks.view_all only your own tasks are shown (backend enforces this too)
      setTasks(canViewAll
        ? data
        : data.filter(t => t.assigned_to === currentUserId || t.created_by === currentUserId));
    } catch (error) {
      console.error('Error fetching tasks:', error);
      toast.error(apiErrorMessage(error, 'Failed to load tasks'));
    } finally {
      setLoading(false);
    }
  }, [filter, canViewAll, currentUserId]);

  useEffect(() => {
    fetchTasks();
  }, [fetchTasks]);

  // Users do not depend on the task filters; load them once.
  // The team list is only needed to assign to others or to see everyone's workload.
  useEffect(() => {
    if (!canAssignOthers && !canViewAll) {
      setUsers(currentUser ? [currentUser] : []);
      return;
    }
    const fetchUsers = async () => {
      try {
        const response = await api.get('users/');
        setUsers(Array.isArray(response.data) ? response.data : (response.data.results || []));
      } catch (error) {
        console.error('Error fetching users:', error);
      }
    };
    fetchUsers();
  }, [canAssignOthers, canViewAll, currentUser]);

  const openCreate = () => {
    // Without tasks.assign_others a task can only be assigned to yourself
    setNewTask(canAssignOthers ? emptyTask() : { ...emptyTask(), assigned_to: currentUserId ?? '' });
    setIsModalOpen(true);
  };

  const openDetail = (task) => {
    setSelectedTask(task);
    setNotesDraft(task.notes || '');
    setIsDetailModalOpen(true);
  };

  const handleCreateTask = async (e) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await api.post('internal-tasks/', newTask);
      toast.success('Task created successfully');
      setIsModalOpen(false);
      setNewTask(emptyTask());
      fetchTasks();
    } catch (error) {
      const data = error.response?.data;
      const detail = data && typeof data === 'object'
        ? (data.detail || Object.values(data).flat()[0])
        : null;
      toast.error(detail ? `Failed to create task: ${detail}` : 'Failed to create task');
    } finally {
      setCreating(false);
    }
  };

  const handleAutoRollover = async () => {
    if (rollingOver) return;
    const ok = await confirmDialog({
      title: 'Run daily sync?',
      message: 'All unfinished tasks that are past their due date will be rolled over to today.',
      confirmText: 'Roll over tasks'
    });
    if (!ok) return;
    setRollingOver(true);
    try {
      const res = await api.post('internal-tasks/auto_rollover/');
      if (res.data.rolled_over > 0) {
        toast.success(`${res.data.rolled_over} tasks rolled over to today!`);
        fetchTasks();
      } else {
        toast.success('No tasks needed rollover.');
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Rollover failed'));
    } finally {
      setRollingOver(false);
    }
  };

  const updateStatus = async (taskId, newStatus) => {
    try {
      await api.patch(`internal-tasks/${taskId}/`, { status: newStatus });
      toast.success('Status updated');
      fetchTasks();
      if (selectedTask && selectedTask.id === taskId) {
        setSelectedTask(prev => ({ ...prev, status: newStatus }));
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to update status'));
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedTask || savingNotes) return;
    setSavingNotes(true);
    try {
      await api.patch(`internal-tasks/${selectedTask.id}/`, { notes: notesDraft });
      toast.success('Notes saved');
      fetchTasks();
      setIsDetailModalOpen(false);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Failed to save notes'));
    } finally {
      setSavingNotes(false);
    }
  };

  const getMeta = (task) => ({
    categoryData: categories.find(c => c.value === task.category) || categories[categories.length - 1],
    priorityData: priorities.find(p => p.value === task.priority) || priorities[0],
    statusData: statuses.find(s => s.value === task.status) || statuses[0],
  });

  const renderEmpty = () => (
    <div className="glass-card" style={{ textAlign: 'center', padding: '56px 24px' }}>
      <ClipboardList size={40} aria-hidden="true" style={{ color: 'var(--text-tertiary)', margin: '0 auto 12px', display: 'block' }} />
      <p style={{ fontWeight: '700', marginBottom: '4px' }}>No open tasks</p>
      <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-md)', marginBottom: '16px' }}>
        {(filter.category || filter.priority) ? 'No tasks match the selected filters.' : (canCreate ? 'Create a task to get started.' : 'Nothing assigned to you right now.')}
      </p>
      {canCreate && (
        <button type="button" className="btn-primary" onClick={openCreate}>
          <Plus size={16} aria-hidden="true" /> {canAssignOthers ? 'Assign Task' : 'New Task'}
        </button>
      )}
    </div>
  );

  const renderListView = () => {
    if (tasks.length === 0) return renderEmpty();

    if (isMobile) {
      return (
        <ul style={{ display: 'flex', flexDirection: 'column', gap: '16px', listStyle: 'none' }}>
          {tasks.map(task => {
            const { categoryData, priorityData, statusData } = getMeta(task);
            return (
              <li key={task.id}>
                <button
                  type="button"
                  className="glass-card interactive"
                  onClick={() => openDetail(task)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                    borderLeft: `4px solid ${priorityData.color}`,
                    color: 'inherit',
                    font: 'inherit'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', width: '100%' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: '700', fontSize: '15px', color: 'var(--text-primary)', marginBottom: '4px' }}>{task.title}</div>
                      {task.description && (
                        <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', lineHeight: '1.4' }}>
                          {task.description.length > 80 ? `${task.description.substring(0, 80)}…` : task.description}
                        </div>
                      )}
                    </div>
                    <span style={{
                      fontSize: '11px',
                      color: statusData.color,
                      fontWeight: '800',
                      background: `${statusData.color}12`,
                      padding: '4px 8px',
                      borderRadius: '6px',
                      border: `1px solid ${statusData.color}33`,
                      textTransform: 'uppercase',
                      flexShrink: 0
                    }}>
                      {statusData.label}
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <span style={{ fontSize: 'var(--font-xs)', padding: '2px 8px', borderRadius: '4px', background: `${categoryData.color}12`, color: categoryData.color, fontWeight: '700' }}>{categoryData.label}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'var(--font-xs)', fontWeight: '700', color: priorityData.color }}>
                      <Flag size={10} fill={priorityData.color} aria-hidden="true" /> {priorityData.label} priority
                    </span>
                    {task.rollover_count > 0 && (
                      <span style={{ color: 'var(--danger-text)', fontWeight: '800', fontSize: '11px', background: 'var(--danger-soft)', padding: '2px 8px', borderRadius: '4px' }}>
                        Rolled over {task.rollover_count}x
                      </span>
                    )}
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', width: '100%', paddingTop: '10px', borderTop: '1px solid var(--border-color)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <span style={avatarStyle(24)} aria-hidden="true">{task.assigned_to_name?.charAt(0).toUpperCase()}</span>
                      <span style={{ fontSize: 'var(--font-xs)', fontWeight: '600', color: 'var(--text-secondary)' }}>{task.assigned_to_name}</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'var(--font-xs)', color: 'var(--text-secondary)', fontWeight: '600' }}>
                      <Calendar size={12} aria-hidden="true" />
                      <span className="sr-only">Due</span>
                      {formatDueDate(task.due_date)}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      );
    }

    return (
      <div className="table-container">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Task</th>
              <th scope="col">Assignee</th>
              <th scope="col">Category</th>
              <th scope="col">Priority</th>
              <th scope="col">Due</th>
              <th scope="col">Rollover</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map(task => {
              const { categoryData, priorityData, statusData } = getMeta(task);
              return (
                <tr key={task.id} onClick={() => openDetail(task)} style={{ cursor: 'pointer' }}>
                  <td>
                    {/* Real button so keyboard users can open the task */}
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); openDetail(task); }}
                      style={{ background: 'none', padding: 0, textAlign: 'left', fontWeight: '600', color: 'var(--text-primary)', fontSize: '14px' }}
                    >
                      {task.title}
                    </button>
                    {task.description && (
                      <div style={{ fontSize: 'var(--font-xs)', color: 'var(--text-tertiary)' }}>
                        {task.description.length > 50 ? `${task.description.substring(0, 50)}…` : task.description}
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={avatarStyle(20)} aria-hidden="true">{task.assigned_to_name?.charAt(0).toUpperCase()}</span>
                      <span>{task.assigned_to_name}</span>
                    </div>
                  </td>
                  <td><span style={{ fontSize: 'var(--font-xs)', padding: '2px 8px', borderRadius: '4px', background: `${categoryData.color}12`, color: categoryData.color, fontWeight: '600' }}>{categoryData.label}</span></td>
                  <td><span style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'var(--font-xs)', fontWeight: '600', color: priorityData.color }}><Flag size={12} fill={priorityData.color} aria-hidden="true" /> {priorityData.label}</span></td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDueDate(task.due_date, '-')}</td>
                  <td>{task.rollover_count > 0 ? <span style={{ color: 'var(--danger-text)', fontWeight: '700', fontSize: 'var(--font-xs)' }}>{task.rollover_count}x</span> : '-'}</td>
                  <td><span style={{ fontSize: 'var(--font-xs)', color: statusData.color, fontWeight: '700', textTransform: 'uppercase' }}>{statusData.label}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderLoading = () => (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <span className="sr-only" role="status">Loading tasks…</span>
      {Array.from({ length: 5 }).map((_, i) => (
        <span key={i} className="skeleton" style={{ height: isMobile ? '120px' : '52px' }} aria-hidden="true" />
      ))}
    </div>
  );

  const selectStyle = { padding: '8px 12px', borderRadius: 'var(--radius-sm)', background: '#ffffff', fontWeight: '600', fontSize: 'var(--font-sm)', width: 'auto' };

  return (
    <div className="page-container">
      <header className="page-header-responsive" style={{ marginBottom: '32px' }}>
        <div>
          <h1 style={{ fontSize: 'var(--font-3xl)', fontWeight: '800', color: 'var(--text-primary)' }}>Team Tasks</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-md)' }}>Delegate internal work and track each person's daily workload.</p>
        </div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
          {canDailySync && (
            <button
              type="button"
              onClick={handleAutoRollover}
              disabled={rollingOver}
              className="btn-secondary"
              style={{ flex: isMobile ? 1 : 'none' }}
            >
              <Clock size={18} aria-hidden="true" /> {rollingOver ? 'Syncing…' : 'Daily Sync'}
            </button>
          )}
          {canCreate && (
            <button type="button" onClick={openCreate} className="btn-primary" style={{ flex: isMobile ? 1 : 'none' }}>
              <Plus size={18} aria-hidden="true" /> {canAssignOthers ? 'Assign Task' : 'New Task'}
            </button>
          )}
        </div>
      </header>

      {/* Workload Matrix */}
      {!isMobile && users.length > 0 && (
        <section aria-label="Workload by team member" style={{ display: 'flex', gap: '20px', marginBottom: '32px', overflowX: 'auto', paddingBottom: '16px' }}>
          {users
            .filter(u => canViewAll || u.id === currentUserId)
            .map(u => {
              const userTasks = tasks.filter(t => t.assigned_to === u.id && t.status !== 'completed');
              const overdue = userTasks.filter(t => t.status === 'overdue').length;
              return (
                <div key={u.id} className="glass-card" style={{ padding: '16px', minWidth: '180px', flex: '0 0 auto', border: overdue > 0 ? '1px solid #fecaca' : '1px solid var(--border-color)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                    <span style={avatarStyle(32)} aria-hidden="true">{u.username.charAt(0).toUpperCase()}</span>
                    <div style={{ fontWeight: '700', fontSize: 'var(--font-sm)' }}>{u.id === currentUser?.id ? 'Your Workload' : u.username}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '16px' }}>
                    <div><div style={{ fontSize: '11px', color: 'var(--text-tertiary)', fontWeight: '600' }}>ACTIVE</div><div style={{ fontWeight: '800' }}>{userTasks.length}</div></div>
                    {overdue > 0 && <div><div style={{ fontSize: '11px', color: 'var(--danger-text)', fontWeight: '600' }}>OVERDUE</div><div style={{ fontWeight: '800', color: 'var(--danger-text)' }}>{overdue}</div></div>}
                  </div>
                </div>
              );
            })}
        </section>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', marginBottom: '24px', background: 'var(--bg-secondary)', border: '1px solid var(--border-color)', padding: '16px', borderRadius: 'var(--radius-lg)', gap: '12px' }}>
        <label htmlFor="task-filter-category" className="sr-only">Filter by category</label>
        <select id="task-filter-category" className="glass-input" value={filter.category} onChange={e => setFilter({ ...filter, category: e.target.value })} style={selectStyle}>
          <option value="">All Categories</option>
          {categories.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <label htmlFor="task-filter-priority" className="sr-only">Filter by priority</label>
        <select id="task-filter-priority" className="glass-input" value={filter.priority} onChange={e => setFilter({ ...filter, priority: e.target.value })} style={selectStyle}>
          <option value="">All Priorities</option>
          {priorities.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
        </select>
        {(filter.category || filter.priority) && (
          <button type="button" className="btn-text" onClick={() => setFilter({ status: '', category: '', priority: '' })}>
            Clear filters
          </button>
        )}
      </div>

      {loading ? renderLoading() : renderListView()}

      <Dialog
        open={isModalOpen}
        onClose={() => { if (!creating) setIsModalOpen(false); }}
        title="Assign a new task"
        maxWidth={520}
        closeOnBackdrop={!creating}
        footer={(
          <>
            <button type="button" className="btn-secondary" onClick={() => setIsModalOpen(false)} disabled={creating}>Cancel</button>
            <button type="submit" form="create-task-form" className="btn-primary" disabled={creating}>
              {creating ? 'Creating…' : 'Create Task'}
            </button>
          </>
        )}
      >
        <form id="create-task-form" onSubmit={handleCreateTask} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={fieldStyle}>
            <label htmlFor="task-title" style={fieldLabelStyle}>Task title</label>
            <input id="task-title" className="glass-input" type="text" placeholder="e.g. Monthly Finance Audit" required value={newTask.title} onChange={e => setNewTask({ ...newTask, title: e.target.value })} />
          </div>
          <div style={fieldStyle}>
            <label htmlFor="task-description" style={fieldLabelStyle}>Description</label>
            <textarea id="task-description" className="glass-input" placeholder="Add details..." value={newTask.description} onChange={e => setNewTask({ ...newTask, description: e.target.value })} style={{ minHeight: '100px', resize: 'vertical' }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '16px' }}>
            <div style={fieldStyle}>
              <label htmlFor="task-assignee" style={fieldLabelStyle}>Assignee</label>
              {canAssignOthers ? (
                <select id="task-assignee" className="glass-input" value={newTask.assigned_to} onChange={e => setNewTask({ ...newTask, assigned_to: e.target.value })} required>
                  <option value="">Select User</option>
                  {users.map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              ) : (
                <input id="task-assignee" className="glass-input" value={`${currentUser?.username || 'You'} (you)`} readOnly aria-readonly="true" />
              )}
            </div>
            <div style={fieldStyle}>
              <label htmlFor="task-due" style={fieldLabelStyle}>Due date</label>
              <input id="task-due" className="glass-input" type="date" value={newTask.due_date} onChange={e => setNewTask({ ...newTask, due_date: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '16px' }}>
            <div style={fieldStyle}>
              <label htmlFor="task-priority" style={fieldLabelStyle}>Priority</label>
              <select id="task-priority" className="glass-input" value={newTask.priority} onChange={e => setNewTask({ ...newTask, priority: e.target.value })}>
                {priorities.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </div>
            <div style={fieldStyle}>
              <label htmlFor="task-category" style={fieldLabelStyle}>Category</label>
              <select id="task-category" className="glass-input" value={newTask.category} onChange={e => setNewTask({ ...newTask, category: e.target.value })}>
                {categories.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={isDetailModalOpen && !!selectedTask}
        onClose={() => { if (!savingNotes) setIsDetailModalOpen(false); }}
        title={selectedTask?.title}
        maxWidth={800}
      >
        {selectedTask && (
          <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '32px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <h3 style={{ ...fieldLabelStyle, marginBottom: '6px' }}>Description</h3>
              <p style={{ marginBottom: '24px', color: 'var(--text-secondary)', fontSize: 'var(--font-md)', whiteSpace: 'pre-wrap' }}>{selectedTask.description || 'No description provided'}</p>

              {canEdit ? (
                <>
                  <label htmlFor="task-notes-edit" style={{ ...fieldLabelStyle, display: 'block', marginBottom: '6px' }}>Internal notes</label>
                  <textarea
                    id="task-notes-edit"
                    className="glass-input"
                    value={notesDraft}
                    onChange={e => setNotesDraft(e.target.value)}
                    placeholder="Add progress notes..."
                    style={{ minHeight: '120px', marginBottom: '16px', resize: 'vertical' }}
                  />
                  <button type="button" onClick={handleSaveNotes} disabled={savingNotes} className="btn-primary" style={{ width: '100%' }}>
                    {savingNotes ? 'Saving…' : 'Update Task Notes'}
                  </button>
                </>
              ) : (
                <>
                  <h3 style={{ ...fieldLabelStyle, marginBottom: '6px' }}>Internal notes</h3>
                  <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-md)', whiteSpace: 'pre-wrap' }}>{selectedTask.notes || 'No notes yet'}</p>
                </>
              )}
            </div>
            <div style={{ width: isMobile ? '100%' : '250px', flexShrink: 0 }}>
              <div style={{ background: 'var(--bg-primary)', border: '1px solid var(--border-color)', padding: '20px', borderRadius: 'var(--radius-lg)', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div>
                  <label htmlFor="task-status" style={{ ...fieldLabelStyle, display: 'block', marginBottom: '8px' }}>Status</label>
                  {canEdit ? (
                    <select id="task-status" className="glass-input" value={selectedTask.status} onChange={e => updateStatus(selectedTask.id, e.target.value)} style={{ fontWeight: '600' }}>
                      {statuses.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  ) : (
                    <input id="task-status" className="glass-input" readOnly aria-readonly="true" value={(statuses.find(s => s.value === selectedTask.status) || {}).label || selectedTask.status} />
                  )}
                </div>
                <div>
                  <div style={{ ...fieldLabelStyle, marginBottom: '8px' }}>Assignee</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <span style={avatarStyle(32)} aria-hidden="true">
                      {selectedTask.assigned_to_name ? selectedTask.assigned_to_name.charAt(0).toUpperCase() : '?'}
                    </span>
                    <span style={{ fontWeight: '700', fontSize: 'var(--font-md)' }}>{selectedTask.assigned_to_name}</span>
                  </div>
                </div>
                <div>
                  <div style={{ ...fieldLabelStyle, marginBottom: '8px' }}>Created by</div>
                  <span style={{ fontWeight: '600', fontSize: 'var(--font-sm)', color: 'var(--text-secondary)' }}>{selectedTask.created_by_name || 'System'}</span>
                </div>
                <div>
                  <div style={{ ...fieldLabelStyle, marginBottom: '8px' }}>Due date</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '600', fontSize: 'var(--font-md)' }}>
                    <Calendar size={16} aria-hidden="true" style={{ color: 'var(--text-secondary)' }} />
                    {formatDueDate(selectedTask.due_date, 'No date')}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};

export default InternalTasks;
