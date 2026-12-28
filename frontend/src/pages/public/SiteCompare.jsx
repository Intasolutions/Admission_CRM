import React from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { publicApi, rupees } from '../../api/public';
import { useCompare, useLoad, usePageMeta } from './usePublic';
import { PageHead, Reveal } from './ui';

const SiteCompare = () => {
  usePageMeta('Compare courses', 'Compare fees, duration and eligibility side by side.');
  const { slugs, toggle } = useCompare();
  const { loading, error, data } = useLoad(() => (slugs.length ? publicApi.compare(slugs) : Promise.resolve([])), [slugs.join(',')]);
  const head = <PageHead eyebrow="Side by side" title="Compare courses" />;
  if (slugs.length === 0) {
    return (
      <>
        {head}
        <div className="wrap section"><p className="statement">Choose two to four courses to compare. <Link to="/site/courses">Browse courses</Link></p></div>
      </>
    );
  }
  if (loading && !data) return <>{head}<p role="status" className="wrap page-wait">Loading…</p></>;
  if (error) return <>{head}<p role="alert" className="wrap page-wait error">Could not load the comparison. Please try again.</p></>;
  const rows = [
    ['College', (c) => c.college?.name], ['City', (c) => c.college?.city], ['University', (c) => c.university?.name || '—'], ['Total fee', (c) => rupees(c.fee_total)],
    ['Duration', (c) => c.duration || '—'], ['Eligibility', (c) => c.eligibility || '—'],
    ['Next intake', (c) => c.intakes[0]?.label || '—'],
  ];
  return (
    <>
      {head}
      <Reveal className="wrap section">
        <div className="table-wrap">
          <table className="compare-table">
            <thead><tr><th scope="col">&nbsp;</th>{(data || []).map((c) => (
              <th key={c.slug} scope="col"><Link to={`/site/courses/${c.slug}`}>{c.name}</Link><br />
                <button type="button" className="remove" onClick={() => toggle(c.slug)}><X size={14} aria-hidden="true" /> Remove</button></th>))}</tr></thead>
            <tbody>{rows.map(([label, get]) => <tr key={label}><th scope="row">{label}</th>{(data || []).map((c) => <td key={c.slug}>{get(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      </Reveal>
    </>
  );
};

export default SiteCompare;
