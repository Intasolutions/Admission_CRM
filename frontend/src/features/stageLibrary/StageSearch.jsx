import React, { useId, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { KindBadge } from './StageParts';
import { labelStyle, teamInfo, usedInLabel } from './stageOptions';
import useStageSearch from './useStageSearch';

const SHOWN = 8;

/**
 * Search the Stage library and pick a stage.
 *  - `pipelineId`: the entries this pipeline already has are marked "already here" and cannot be picked again.
 *  - `excludeIds`: library ids already chosen elsewhere on the screen (they are marked "already added").
 *  - `hideKinds`: stage types that are not offered (the campaign form leaves out Lost / Next Intake / Domestic: they come with the pipeline).
 *  - `onPick(entry)`: the person pressed Add on a result.
 *  - `onCreate(name)`: when given, the last line offers "Create "xyz" as a new stage".
 *  - `refreshKey`: change it to load the list again (after something was added).
 */
const StageSearch = ({ label = 'Search the Stage library', placeholder = 'Type a stage name, for example Counselling', pipelineId = null, excludeIds = [], hideKinds = [], onPick, onCreate = null, busy = false, pickLabel = 'Add', refreshKey = 0 }) => {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const filters = pipelineId ? { pipeline_id: pipelineId } : {};
  const found = useStageSearch(query, filters, refreshKey);
  const { loading, error } = found;
  const rows = hideKinds.length ? found.rows.filter((r) => !hideKinds.includes(r.kind)) : found.rows;
  const typed = query.trim();
  const exact = rows.some((r) => r.name.trim().toLowerCase() === typed.toLowerCase());
  const shown = rows.slice(0, SHOWN);

  return (
    <div role="search">
      <label htmlFor={inputId} style={labelStyle}>{label}</label>
      <div style={{ position: 'relative' }}>
        <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
        <input
          id={inputId} type="search" className="glass-input" style={{ paddingLeft: 36 }} autoComplete="off"
          placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <p role="status" className="sr-only">{loading ? 'Searching…' : `${rows.length} ${rows.length === 1 ? 'stage' : 'stages'} found`}</p>
      {error && <p role="alert" className="ui-field-error">{error}</p>}
      <ul aria-label="Stage library results" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 6, opacity: loading ? 0.6 : 1 }}>
        {shown.map((entry) => {
          const here = entry.in_pipeline === true;
          const added = excludeIds.map(String).includes(String(entry.id));
          const team = entry.team && entry.team !== 'none' ? teamInfo(entry.team).short : '';
          return (
            <li key={entry.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', border: '1px solid var(--border-color)', borderRadius: 10, background: 'var(--bg-secondary, transparent)' }}>
              <span aria-hidden="true" style={{ width: 14, height: 14, borderRadius: '50%', background: entry.color, flexShrink: 0, boxShadow: 'inset 0 0 0 1px rgba(15,23,42,.15)' }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 700 }}>{entry.name}</span>
                  <KindBadge kind={entry.kind} />
                  {team && <span style={{ fontSize: 11, color: 'var(--text-secondary)', fontWeight: 700, textTransform: 'uppercase' }}>{team}</span>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{usedInLabel(entry.used_in_count)}</div>
              </div>
              {here || added ? (
                <span style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{here ? 'already here' : 'already added'}</span>
              ) : (
                <button type="button" className="btn-secondary" style={{ minHeight: 36, whiteSpace: 'nowrap' }} disabled={busy} aria-label={`${pickLabel} ${entry.name}`} onClick={() => onPick(entry)}>
                  <Plus size={16} aria-hidden="true" /> {pickLabel}
                </button>
              )}
            </li>
          );
        })}
        {!loading && !error && rows.length === 0 && (
          <li style={{ fontSize: 13, color: 'var(--text-secondary)', padding: '4px 2px' }}>
            {typed ? `No stage in the library matches “${typed}”.` : 'The Stage library has no stages yet.'}
          </li>
        )}
        {onCreate && typed && !exact && (
          <li>
            <button type="button" className="btn-secondary" style={{ minHeight: 40, width: '100%', justifyContent: 'center' }} disabled={busy} onClick={() => onCreate(typed)}>
              <Plus size={16} aria-hidden="true" /> Create “{typed}” as a new stage
            </button>
          </li>
        )}
      </ul>
      {rows.length > SHOWN && <p style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '6px 0 0' }}>Showing {SHOWN} of {rows.length}. Type more to narrow the list.</p>}
    </div>
  );
};

export default StageSearch;
