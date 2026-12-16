// Pure helpers over the permission catalog (GET rbac/catalog/).
// Dependencies: a permission's `requires` codes are switched on automatically, and a
// permission cannot be switched off while another enabled permission requires it.

export const PRESET_COLORS = [
  '#7c3aed', '#4f46e5', '#2563eb', '#0891b2', '#047857',
  '#65a30d', '#b45309', '#dc2626', '#db2777', '#475569',
];

export const ACTION_LABELS = {
  role_created: 'Role created',
  role_updated: 'Role updated',
  role_deleted: 'Role deleted',
  role_cloned: 'Role duplicated',
  role_assigned: 'Role assigned',
  overrides_changed: 'Personal exceptions changed',
  user_activated: 'User activated',
  user_deactivated: 'User deactivated',
};

const EMPTY = { modules: [], scopes: [], pipelines: [] };

export function buildCatalogIndex(catalog) {
  const { modules = [], scopes = [], pipelines = [] } = catalog || EMPTY;
  const byCode = new Map();
  const moduleOf = new Map();
  const directDependents = new Map();
  modules.forEach((m) => {
    (m.permissions || []).forEach((p) => {
      byCode.set(p.code, p);
      moduleOf.set(p.code, m);
    });
  });
  byCode.forEach((p) => {
    (p.requires || []).forEach((req) => {
      if (!directDependents.has(req)) directDependents.set(req, []);
      directDependents.get(req).push(p.code);
    });
  });
  const scopeByKey = new Map(scopes.map((s) => [s.key, s]));
  return {
    modules,
    scopes,
    pipelines,
    byCode,
    moduleOf,
    directDependents,
    scopeByKey,
    allCodes: [...byCode.keys()],
    total: byCode.size,
  };
}

export const labelOf = (index, code) => index?.byCode.get(code)?.label || code;
export const isDanger = (index, code) => !!index?.byCode.get(code)?.danger;
export const scopeLabel = (index, key) => index?.scopeByKey.get(key)?.label || key || '—';

/** Every code `code` needs, directly or indirectly (not including itself). */
export function requirementsOf(index, code, seen = new Set()) {
  const p = index.byCode.get(code);
  (p?.requires || []).forEach((r) => {
    if (!seen.has(r)) {
      seen.add(r);
      requirementsOf(index, r, seen);
    }
  });
  return seen;
}

/** Adds all requirements of every code in the set (returns a new Set). */
export function withRequirements(index, codes) {
  const out = new Set(codes);
  [...out].forEach((c) => requirementsOf(index, c).forEach((r) => out.add(r)));
  return out;
}

/** Enabled codes in `set` that (directly or indirectly) require `code`. */
export function activeDependents(index, code, set) {
  const out = [];
  const visit = (c) => {
    (index.directDependents.get(c) || []).forEach((d) => {
      if (set.has(d) && !out.includes(d)) {
        out.push(d);
        visit(d);
      }
    });
  };
  visit(code);
  return out;
}

/** Turns a code on (with requirements). Returns { next, added } */
export function enableCode(index, set, code) {
  const next = new Set(set);
  const added = [];
  [code, ...requirementsOf(index, code)].forEach((c) => {
    if (!next.has(c)) {
      next.add(c);
      added.push(c);
    }
  });
  return { next, added };
}

/**
 * Removes `codes` but keeps any that are still required by remaining codes.
 * Returns { next, kept } where kept lists codes that could not be removed.
 */
export function removeCodes(index, set, codes) {
  const remaining = new Set([...set].filter((c) => !codes.includes(c)));
  const next = withRequirements(index, remaining);
  const kept = codes.filter((c) => next.has(c) && set.has(c));
  return { next, kept };
}

/** Effective = (role permissions ∪ grant) − revoke */
export const effectiveFrom = (roleCodes, grant, revoke) => {
  const out = new Set([...roleCodes, ...grant]);
  revoke.forEach((c) => out.delete(c));
  return out;
};

export function diffSets(before, after) {
  const added = [...after].filter((c) => !before.has(c));
  const removed = [...before].filter((c) => !after.has(c));
  return { added, removed };
}

/** Codes treated as "read-only" for presets: any view* action, plus report access. */
export const isReadOnlyCode = (code) => {
  const [moduleKey, action = ''] = code.split('.');
  return action.startsWith('view') || moduleKey === 'reports';
};

export function presetCodes(index, preset, moduleKey) {
  const pool = moduleKey
    ? (index.modules.find((m) => m.key === moduleKey)?.permissions || []).map((p) => p.code)
    : index.allCodes;
  if (preset === 'full') return pool;
  if (preset === 'readonly') return pool.filter(isReadOnlyCode);
  return [];
}

export const relativeTime = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.round((d.getTime() - Date.now()) / 1000);
  const abs = Math.abs(diffSec);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  if (abs < 60) return rtf.format(diffSec, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), 'day');
  if (abs < 86400 * 365) return rtf.format(Math.round(diffSec / (86400 * 30)), 'month');
  return rtf.format(Math.round(diffSec / (86400 * 365)), 'year');
};

export const absoluteTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
};

export const displayName = (u) => {
  if (!u) return '';
  const full = [u.first_name, u.last_name].filter(Boolean).join(' ').trim();
  return full || u.username || `User ${u.id}`;
};

/** A user's role id, falling back to matching the role key. */
export const roleIdOf = (u, roles) => u?.role_id ?? roles.find((r) => r.key === u?.role)?.id ?? null;
