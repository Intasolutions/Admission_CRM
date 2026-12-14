import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserCog,
  UserX,
  SlidersHorizontal,
} from 'lucide-react';
import { apiErrorMessage } from '../../api/errors';
import rbacApi from '../../api/rbac';
import { Banner, PermChip } from './RbacControls';
import { ACTION_LABELS, absoluteTime, displayName, isDanger, labelOf, relativeTime, scopeLabel } from './catalog';

const ACTION_ICONS = {
  role_created: Plus,
  role_updated: PenLine,
  role_deleted: Trash2,
  role_cloned: Copy,
  role_assigned: UserCog,
  overrides_changed: SlidersHorizontal,
  user_activated: UserCheck,
  user_deactivated: UserX,
};

const ACTION_TONE = {
  role_deleted: 'danger',
  user_deactivated: 'danger',
  role_created: 'success',
  role_cloned: 'success',
  user_activated: 'success',
};

const FIELD_NAMES = {
  name: 'Name',
  description: 'Description',
  color: 'Colour',
  lead_scope: 'Lead access',
  role: 'Role',
  is_active: 'Active',
};

const formatValue = (index, field, v) => {
  if (v === null || v === undefined || v === '') return '(empty)';
  if (field === 'lead_scope') return scopeLabel(index, v);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (Array.isArray(v)) return v.join(', ') || '(none)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

const AuditEntry = ({ entry, index }) => {
  const Icon = ACTION_ICONS[entry.action] || PenLine;
  const changes = entry.changes || {};
  const added = changes.added || [];
  const removed = changes.removed || [];
  const fields = Object.entries(changes.fields || {});
  const tone = ACTION_TONE[entry.action] || 'neutral';
  return (
    <li className="rbac-audit-item">
      <span className={`rbac-audit-icon rbac-audit-icon--${tone}`} aria-hidden="true">
        <Icon size={16} />
      </span>
      <div className="rbac-audit-body">
        <div className="rbac-audit-head">
          <span>
            <strong>{entry.actor?.username || 'System'}</strong>{' '}
            <span className="rbac-audit-action">{(ACTION_LABELS[entry.action] || entry.action).toLowerCase()}</span>
            {' · '}
            <strong>{entry.target_label || `${entry.target_type} #${entry.target_id}`}</strong>
            <span className="rbac-muted"> ({entry.target_type === 'user' ? 'user' : 'role'})</span>
          </span>
          <time dateTime={entry.created_at} title={absoluteTime(entry.created_at)} className="rbac-audit-time">
            {relativeTime(entry.created_at)}
            <span className="rbac-muted"> · {absoluteTime(entry.created_at)}</span>
          </time>
        </div>
        {fields.length > 0 && (
          <ul className="rbac-audit-fields" role="list">
            {fields.map(([field, pair]) => {
              const [oldV, newV] = Array.isArray(pair) ? pair : [undefined, pair];
              return (
                <li key={field}>
                  <span className="rbac-muted">{FIELD_NAMES[field] || field}:</span> <del>{formatValue(index, field, oldV)}</del> →{' '}
                  <ins>{formatValue(index, field, newV)}</ins>
                </li>
              );
            })}
          </ul>
        )}
        {(added.length > 0 || removed.length > 0) && (
          <div className="rbac-chip-row">
            {added.map((c) => (
              <PermChip key={`a-${c}`} code={c} label={labelOf(index, c)} tone="added" danger={isDanger(index, c)} />
            ))}
            {removed.map((c) => (
              <PermChip key={`r-${c}`} code={c} label={labelOf(index, c)} tone="removed" danger={isDanger(index, c)} />
            ))}
          </div>
        )}
      </div>
    </li>
  );
};

const AuditLog = ({ index, roles, canViewUsers }) => {
  const [page, setPage] = useState(1);
  const [targetType, setTargetType] = useState('');
  const [targetId, setTargetId] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [pageSize, setPageSize] = useState(null);
  const [users, setUsers] = useState(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    const params = { page };
    if (targetType) params.target_type = targetType;
    if (targetType && targetId) params.target_id = targetId;
    rbacApi
      .getAudit(params)
      .then((res) => {
        if (!alive) return;
        const normalised = Array.isArray(res) ? { count: res.length, next: null, previous: null, results: res } : res;
        setData(normalised);
        setError('');
        if (page === 1 && normalised.next) setPageSize(normalised.results.length);
      })
      .catch((err) => {
        if (alive) setError(apiErrorMessage(err, 'Could not load the audit log.'));
      });
    return () => {
      alive = false;
    };
  }, [page, targetType, targetId, tick]);

  useEffect(() => {
    if (targetType !== 'user' || users || !canViewUsers) return undefined;
    let alive = true;
    rbacApi
      .listUsers()
      .then((list) => {
        if (alive) setUsers(list);
      })
      .catch(() => {
        if (alive) setUsers([]);
      });
    return () => {
      alive = false;
    };
  }, [targetType, users, canViewUsers]);

  const totalPages = pageSize && data ? Math.max(1, Math.ceil(data.count / pageSize)) : null;
  const targets = targetType === 'role' ? roles : targetType === 'user' ? users || [] : [];

  return (
    <div>
      <div className="rbac-filterbar">
        <label className="rbac-inline-select">
          <span className="sr-only">Target type</span>
          <select
            className="glass-input"
            value={targetType}
            onChange={(e) => {
              setTargetType(e.target.value);
              setTargetId('');
              setPage(1);
            }}
          >
            <option value="">All changes</option>
            <option value="role">Role changes</option>
            {canViewUsers && <option value="user">User changes</option>}
          </select>
        </label>
        {targetType && (
          <label className="rbac-inline-select">
            <span className="sr-only">{targetType === 'role' ? 'Role' : 'User'}</span>
            <select
              className="glass-input"
              value={targetId}
              onChange={(e) => {
                setTargetId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{targetType === 'role' ? 'Any role' : 'Any user'}</option>
              {targets.map((t) => (
                <option key={t.id} value={t.id}>
                  {targetType === 'role' ? t.name : displayName(t)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button type="button" className="btn-secondary" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh
        </button>
      </div>

      {error && (
        <Banner tone="danger" icon={AlertTriangle} title="Couldn't load the audit log" role="alert">
          {error}
        </Banner>
      )}
      {!data && !error && <div className="glass-card skeleton" style={{ height: 260 }} aria-label="Loading audit log" />}

      {data && (
        <div className="glass-card rbac-panel">
          <p className="rbac-muted" aria-live="polite" style={{ marginTop: 0 }}>
            {data.count} change{data.count === 1 ? '' : 's'} recorded
          </p>
          {data.results.length === 0 ? (
            <p className="rbac-empty">No changes recorded{targetType ? ' for this filter' : ' yet'}.</p>
          ) : (
            <ol className="rbac-audit-list" role="list">
              {data.results.map((entry) => (
                <AuditEntry key={entry.id} entry={entry} index={index} />
              ))}
            </ol>
          )}
          {(data.next || data.previous) && (
            <nav className="rbac-pagination" aria-label="Audit log pages">
              <button type="button" className="btn-secondary" disabled={!data.previous} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                <ChevronLeft size={16} aria-hidden="true" /> Newer
              </button>
              <span aria-live="polite">
                Page {page}
                {totalPages ? ` of ${totalPages}` : ''}
              </span>
              <button type="button" className="btn-secondary" disabled={!data.next} onClick={() => setPage((p) => p + 1)}>
                Older <ChevronRight size={16} aria-hidden="true" />
              </button>
            </nav>
          )}
        </div>
      )}
    </div>
  );
};

export default AuditLog;
