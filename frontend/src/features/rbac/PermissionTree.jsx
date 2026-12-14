import React, { useId, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { ChevronDown, ChevronRight, Search, Check, X as XIcon } from 'lucide-react';
import { Switch, TriCheckbox, DangerBadge } from './RbacControls';
import {
  activeDependents,
  effectiveFrom,
  enableCode,
  labelOf,
  presetCodes,
  removeCodes,
  requirementsOf,
  withRequirements,
} from './catalog';

const listLabels = (index, codes) => codes.map((c) => `“${labelOf(index, c)}”`).join(', ');


const SOURCE_TEXT = {
  role: 'From role',
  granted: 'Granted to this user',
  revoked: 'Revoked for this user',
  none: 'Not included',
};

/**
 * Permission tree grouped by module.
 *
 * mode="toggle":   value (Set of codes) / onChange(nextSet) / baseline (Set, marks changed rows)
 * mode="override": roleCodes (Set), overrides ({grant:Set, revoke:Set}) / onChange({grant, revoke})
 * rowFilter(code, { effective, source }) optionally hides rows.
 */
const PermissionTree = ({
  index,
  mode = 'toggle',
  value,
  onChange,
  baseline,
  readOnly = false,
  roleCodes,
  overrides,
  rowFilter,
  showRolePresets = true,
  toolbarExtra = null,
}) => {
  const uid = useId();
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const isOverride = mode === 'override';

  const effective = useMemo(
    () => (isOverride ? effectiveFrom(roleCodes, overrides.grant, overrides.revoke) : value),
    [isOverride, roleCodes, overrides, value]
  );

  const sourceOf = (code) => {
    if (!isOverride) return effective.has(code) ? 'role' : 'none';
    if (overrides.revoke.has(code)) return 'revoked';
    if (overrides.grant.has(code) && !roleCodes.has(code)) return 'granted';
    if (roleCodes.has(code)) return 'role';
    return overrides.grant.has(code) ? 'granted' : 'none';
  };

  const q = query.trim().toLowerCase();
  const visibleModules = useMemo(() => {
    return index.modules
      .map((m) => {
        const moduleMatch = q && `${m.label} ${m.key}`.toLowerCase().includes(q);
        const perms = (m.permissions || []).filter((p) => {
          if (q && !moduleMatch) {
            const hay = `${p.label} ${p.code} ${p.description || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          if (rowFilter) {
            const eff = effective.has(p.code);
            let source = 'none';
            if (isOverride) {
              if (overrides.revoke.has(p.code)) source = 'revoked';
              else if (overrides.grant.has(p.code) && !roleCodes.has(p.code)) source = 'granted';
              else if (roleCodes.has(p.code)) source = 'role';
            } else if (eff) source = 'role';
            return rowFilter(p.code, { effective: eff, source });
          }
          return true;
        });
        return { module: m, perms };
      })
      .filter((g) => g.perms.length > 0);
  }, [index, q, rowFilter, effective, isOverride, overrides, roleCodes]);

  /* ---------- toggle mode ---------- */
  const toggleCode = (code, on) => {
    if (on) {
      const { next, added } = enableCode(index, value, code);
      const extra = added.filter((c) => c !== code);
      if (extra.length) toast(`Also turned on ${listLabels(index, extra)} — required by “${labelOf(index, code)}”.`);
      onChange(next);
      return;
    }
    const deps = activeDependents(index, code, value);
    if (deps.length) {
      toast.error(`“${labelOf(index, code)}” is required by ${listLabels(index, deps)}. Turn those off first.`);
      return;
    }
    const next = new Set(value);
    next.delete(code);
    onChange(next);
  };

  const setModule = (m, on) => {
    const codes = m.permissions.map((p) => p.code);
    if (on) {
      onChange(withRequirements(index, new Set([...value, ...codes])));
      return;
    }
    const { next, kept } = removeCodes(index, value, codes);
    if (kept.length) toast(`Kept ${listLabels(index, kept)} — other enabled permissions need them.`);
    onChange(next);
  };

  const applyModulePreset = (m, preset) => {
    const codes = m.permissions.map((p) => p.code);
    const target = presetCodes(index, preset, m.key);
    const { next } = removeCodes(index, value, codes.filter((c) => !target.includes(c)));
    onChange(withRequirements(index, new Set([...next, ...target])));
  };

  const applyRolePreset = (preset) => {
    if (preset === 'none') onChange(new Set());
    else onChange(withRequirements(index, new Set(presetCodes(index, preset))));
  };

  /* ---------- override mode ---------- */
  const setOverride = (code, next) => {
    const grant = new Set(overrides.grant);
    const revoke = new Set(overrides.revoke);
    grant.delete(code);
    revoke.delete(code);
    if (next === 'grant') grant.add(code);
    if (next === 'revoke') revoke.add(code);

    const turnsOn = next === 'grant' || (next === 'inherit' && roleCodes.has(code));
    if (turnsOn) {
      const auto = [];
      requirementsOf(index, code).forEach((r) => {
        if (!effectiveFrom(roleCodes, grant, revoke).has(r)) {
          revoke.delete(r);
          if (!roleCodes.has(r)) grant.add(r);
          auto.push(r);
        }
      });
      if (auto.length) toast(`Also granted ${listLabels(index, auto)} — required by “${labelOf(index, code)}”.`);
    } else {
      const deps = activeDependents(index, code, effective);
      if (deps.length && next === 'inherit') {
        toast.error(`“${labelOf(index, code)}” is required by ${listLabels(index, deps)}. Revoke or reset those first.`);
        return;
      }
      if (deps.length) {
        deps.forEach((d) => {
          grant.delete(d);
          if (roleCodes.has(d)) revoke.add(d);
        });
        toast(`Also revoked ${listLabels(index, deps)} — they depend on “${labelOf(index, code)}”.`);
      }
    }
    onChange({ grant, revoke });
  };

  const toggleCollapsed = (key) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const enabledCount = effective.size;

  return (
    <div className="rbac-tree">
      <div className="rbac-tree-toolbar">
        <div className="rbac-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            className="glass-input"
            placeholder="Search permissions…"
            aria-label="Search permissions"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <span className="rbac-muted" aria-live="polite">
          {enabledCount} of {index.total} {isOverride ? 'effective' : 'enabled'}
        </span>
        <div className="rbac-tree-actions">
          {!isOverride && !readOnly && showRolePresets && (
            <label className="rbac-inline-select">
              <span className="sr-only">Apply a preset to the whole role</span>
              <select
                className="glass-input"
                value=""
                onChange={(e) => {
                  if (e.target.value) applyRolePreset(e.target.value);
                }}
              >
                <option value="">Preset for whole role…</option>
                <option value="readonly">Read-only (view everything)</option>
                <option value="full">Full access</option>
                <option value="none">No access</option>
              </select>
            </label>
          )}
          <button type="button" className="btn-text" onClick={() => setCollapsed(new Set())}>
            Expand all
          </button>
          <button
            type="button"
            className="btn-text"
            onClick={() => setCollapsed(new Set(index.modules.map((m) => m.key)))}
          >
            Collapse all
          </button>
          {toolbarExtra}
        </div>
      </div>

      {visibleModules.length === 0 && (
        <p className="rbac-empty">No permissions match{q ? ` “${query.trim()}”` : ' this filter'}.</p>
      )}

      {visibleModules.map(({ module: m, perms }) => {
        const codes = m.permissions.map((p) => p.code);
        const onCount = codes.filter((c) => effective.has(c)).length;
        const triState = onCount === 0 ? 'none' : onCount === codes.length ? 'all' : 'some';
        const isOpen = q ? true : !collapsed.has(m.key);
        const panelId = `${uid}-${m.key}-panel`;
        const changedInModule = baseline ? codes.filter((c) => baseline.has(c) !== value.has(c)).length : 0;

        return (
          <section key={m.key} className="rbac-module" aria-label={m.label}>
            <div className="rbac-module-head">
              {!isOverride && !readOnly && (
                <TriCheckbox
                  state={triState}
                  onChange={(on) => setModule(m, on)}
                  label={`All ${m.label} permissions`}
                />
              )}
              <button
                type="button"
                className="rbac-module-toggle"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => toggleCollapsed(m.key)}
              >
                {isOpen ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                <span className="rbac-module-title">{m.label}</span>
                <span className="rbac-count-pill">
                  {onCount}/{codes.length}
                </span>
                {changedInModule > 0 && (
                  <span className="rbac-changed-pill">{changedInModule} changed</span>
                )}
              </button>
              {!isOverride && !readOnly && (
                <label className="rbac-inline-select rbac-module-preset">
                  <span className="sr-only">Preset for {m.label}</span>
                  <select
                    className="glass-input"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) applyModulePreset(m, e.target.value);
                    }}
                  >
                    <option value="">Preset…</option>
                    <option value="full">Full access</option>
                    <option value="readonly">Read-only</option>
                    <option value="none">No access</option>
                  </select>
                </label>
              )}
            </div>
            {m.description && isOpen && <p className="rbac-module-desc">{m.description}</p>}

            {isOpen && (
              <ul id={panelId} className="rbac-perm-list" role="list">
                {perms.map((p) => {
                  const on = effective.has(p.code);
                  const labelId = `${uid}-${p.code}-l`;
                  const descId = `${uid}-${p.code}-d`;
                  const deps = on ? activeDependents(index, p.code, effective) : [];
                  const changed = baseline ? baseline.has(p.code) !== value.has(p.code) : false;
                  const source = sourceOf(p.code);
                  const ovState = isOverride
                    ? overrides.grant.has(p.code)
                      ? 'grant'
                      : overrides.revoke.has(p.code)
                        ? 'revoke'
                        : 'inherit'
                    : null;

                  return (
                    <li
                      key={p.code}
                      className={`rbac-perm ${changed ? 'is-changed' : ''} ${on ? 'is-on' : ''} ${
                        isOverride && ovState !== 'inherit' ? `is-${ovState}` : ''
                      }`}
                    >
                      {!isOverride && (
                        readOnly ? (
                          <span className={`rbac-state-icon ${on ? 'is-on' : ''}`} aria-hidden="true">
                            {on ? <Check size={14} strokeWidth={3} /> : <XIcon size={14} />}
                          </span>
                        ) : (
                          <Switch
                            checked={on}
                            onChange={(next) => toggleCode(p.code, next)}
                            describedBy={`${labelId} ${descId}`}
                            label={p.label}
                          />
                        )
                      )}
                      {isOverride && (
                        <span className={`rbac-state-icon ${on ? 'is-on' : ''}`} aria-hidden="true">
                          {on ? <Check size={14} strokeWidth={3} /> : <XIcon size={14} />}
                        </span>
                      )}
                      <div className="rbac-perm-body">
                        <div className="rbac-perm-title">
                          <span id={labelId}>{p.label}</span>
                          {p.danger && <DangerBadge />}
                          {changed && <span className="rbac-changed-pill">{value.has(p.code) ? 'Added' : 'Removed'}</span>}
                          {readOnly && !isOverride && <span className="sr-only">{on ? '(enabled)' : '(disabled)'}</span>}
                        </div>
                        <div id={descId} className="rbac-perm-desc">
                          {p.description}
                          <code className="rbac-code">{p.code}</code>
                        </div>
                        {(p.requires?.length > 0 || deps.length > 0) && (
                          <div className="rbac-perm-deps">
                            {p.requires?.length > 0 && (
                              <span>Requires {listLabels(index, p.requires)}</span>
                            )}
                            {deps.length > 0 && (
                              <span className="rbac-required-by">Required by {listLabels(index, deps)}</span>
                            )}
                          </div>
                        )}
                        {isOverride && (
                          <div className="rbac-perm-source">
                            <span className={`rbac-source rbac-source--${source}`}>
                              {on ? 'On' : 'Off'} · {SOURCE_TEXT[source]}
                            </span>
                          </div>
                        )}
                      </div>
                      {isOverride && !readOnly && (
                        <fieldset className="rbac-segmented">
                          <legend className="sr-only">Override for {p.label}</legend>
                          {[
                            ['inherit', `Default (${roleCodes.has(p.code) ? 'on' : 'off'})`],
                            ['grant', 'Grant'],
                            ['revoke', 'Revoke'],
                          ].map(([key, text]) => (
                            <label key={key} className={`rbac-seg ${ovState === key ? 'is-selected' : ''} rbac-seg--${key}`}>
                              <input
                                type="radio"
                                name={`${uid}-${p.code}-ov`}
                                value={key}
                                checked={ovState === key}
                                onChange={() => setOverride(p.code, key)}
                              />
                              <span>{text}</span>
                            </label>
                          ))}
                        </fieldset>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
};

export default PermissionTree;
