import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { publicApi } from '../../api/public';
import { useLoad, usePageMeta } from './usePublic';

const SiteHome = () => {
  usePageMeta('Find your college and course', 'Browse colleges, compare courses and fees, and talk to an admission counselor for free.');
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data: colleges } = useLoad(() => publicApi.colleges(), []);
  const { data: courses } = useLoad(() => publicApi.courses(), []);
  const go = (e) => { e.preventDefault(); navigate(`/site/courses?q=${encodeURIComponent(q)}`); };
  return (
    <>
      <section className="site-hero">
        <h1>Find the right college and course</h1>
        <p>Compare fees, eligibility and intakes. Our counselors guide you from application to seat confirmation.</p>
        <form className="site-search" onSubmit={go} role="search">
          <input aria-label="Search courses" placeholder="Search a course or college, e.g. Nursing" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="site-btn" type="submit">Search</button>
        </form>
      </section>
      <h2>Featured colleges</h2>
      <div className="site-grid">
        {(colleges || []).slice(0, 6).map((c) => (
          <article key={c.id} className="site-card">
            <h3><Link to={`/site/colleges/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted">{[c.city, c.state].filter(Boolean).join(', ')}</p>
            <span className="site-badge">{c.course_count} course{c.course_count === 1 ? '' : 's'}</span>
          </article>
        ))}
        {colleges && colleges.length === 0 && <p className="site-muted">Colleges will appear here soon.</p>}
      </div>
      <h2 style={{ marginTop: 32 }}>Popular courses</h2>
      <div className="site-grid">
        {(courses || []).slice(0, 6).map((c) => (
          <article key={c.id} className="site-card">
            <h3><Link to={`/site/courses/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted">{c.college?.name}</p>
          </article>
        ))}
      </div>
    </>
  );
};

export default SiteHome;
