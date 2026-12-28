import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { publicApi, rupees } from '../../api/public';
import { useCompare, useLoad, usePageMeta } from './usePublic';
import { CardSkeletons, Monogram, Reveal } from './motion';

const SiteCourses = () => {
  usePageMeta('Courses', 'Search courses, filter by city and fees, and compare up to four.');
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') || '');
  const [city, setCity] = useState('');
  const [maxFee, setMaxFee] = useState('');
  const { slugs, toggle, full } = useCompare();
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const { loading, error, data } = useLoad(() => publicApi.courses({ q, city, max_fee: maxFee }), [q, city, maxFee]);
  return (
    <>
      <h1>Courses</h1>
      <div className="site-filters">
        <input aria-label="Search courses" placeholder="Search courses" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
          <option value="">All cities</option>
          {(cities || []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input aria-label="Maximum fee" type="number" min="0" placeholder="Max fee (₹)" value={maxFee} onChange={(e) => setMaxFee(e.target.value)} />
        {slugs.length > 1 && <Link className="site-btn" to="/site/compare">Compare {slugs.length} courses</Link>}
      </div>
      {error && <p className="site-error" role="alert">Could not load courses. Please try again.</p>}
      {!loading && !error && data.length === 0 && <p>No courses match your search.</p>}
      <div className="site-grid">
        {loading && !data && <CardSkeletons count={6} />}
        {(data || []).map((c, i) => (
          <Reveal as="article" key={c.id} index={i} className="site-card link">
            <Monogram name={c.name} />
            <h3><Link to={`/site/courses/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted">{c.college?.name}{c.college?.city ? `, ${c.college.city}` : ''}</p>
            <p>{c.duration && `${c.duration} · `}<strong>{rupees(c.fee_total)}</strong></p>
            <label className="site-muted">
              <input type="checkbox" checked={slugs.includes(c.slug)} disabled={!slugs.includes(c.slug) && full} onChange={() => toggle(c.slug)} /> Compare
            </label>
          </Reveal>
        ))}
      </div>
    </>
  );
};

export default SiteCourses;
