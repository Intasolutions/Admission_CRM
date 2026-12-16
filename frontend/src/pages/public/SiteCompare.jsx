import React from 'react';
import { Link } from 'react-router-dom';
import { publicApi, rupees } from '../../api/public';
import { useCompare, useLoad, usePageMeta } from './usePublic';

const SiteCompare = () => {
  usePageMeta('Compare courses', 'Compare fees, duration and eligibility side by side.');
  const { slugs, toggle } = useCompare();
  const { loading, data } = useLoad(() => (slugs.length ? publicApi.compare(slugs) : Promise.resolve([])), [slugs.join(',')]);
  if (slugs.length === 0) return <><h1>Compare courses</h1><p>Choose two to four courses to compare. <Link to="/site/courses">Browse courses</Link></p></>;
  if (loading) return <p role="status">Loading…</p>;
  const rows = [
    ['College', (c) => c.college?.name], ['City', (c) => c.college?.city], ['Total fee', (c) => rupees(c.fee_total)],
    ['Duration', (c) => c.duration || '—'], ['Eligibility', (c) => c.eligibility || '—'],
    ['Next intake', (c) => c.intakes[0]?.label || '—'],
  ];
  return (
    <>
      <h1>Compare courses</h1>
      <div className="site-table-wrap">
        <table>
          <thead><tr><th scope="col">&nbsp;</th>{data.map((c) => (
            <th key={c.slug} scope="col"><Link to={`/site/courses/${c.slug}`}>{c.name}</Link><br />
              <button type="button" className="site-btn secondary" style={{ marginTop: 6, padding: '4px 10px' }} onClick={() => toggle(c.slug)}>Remove</button></th>))}</tr></thead>
          <tbody>{rows.map(([label, get]) => <tr key={label}><th scope="row">{label}</th>{data.map((c) => <td key={c.slug}>{get(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  );
};

export default SiteCompare;
