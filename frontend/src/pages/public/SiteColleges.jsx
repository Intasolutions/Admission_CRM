import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { publicApi } from '../../api/public';
import { useLoad, usePageMeta } from './usePublic';

const SiteColleges = () => {
  usePageMeta('Colleges', 'All colleges we work with, by city.');
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const { loading, error, data } = useLoad(() => publicApi.colleges({ q, city }), [q, city]);
  return (
    <>
      <h1>Colleges</h1>
      <div className="site-filters">
        <input aria-label="Search colleges" placeholder="Search colleges" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="City" value={city} onChange={(e) => setCity(e.target.value)}>
          <option value="">All cities</option>
          {(cities || []).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {error && <p className="site-error" role="alert">Could not load colleges. Please try again.</p>}
      {!loading && !error && data.length === 0 && <p>No colleges found.</p>}
      <div className="site-grid">
        {(data || []).map((c) => (
          <article key={c.id} className="site-card">
            <h3><Link to={`/site/colleges/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted">{[c.city, c.state, c.country].filter(Boolean).join(', ')}</p>
            {c.accreditation && <p className="site-muted">{c.accreditation}</p>}
            <span className="site-badge">{c.course_count} course{c.course_count === 1 ? '' : 's'}</span>
          </article>
        ))}
      </div>
    </>
  );
};

export default SiteColleges;
