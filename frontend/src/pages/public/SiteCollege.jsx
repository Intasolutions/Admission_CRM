import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { publicApi, rupees } from '../../api/public';
import InquiryForm from './InquiryForm';
import { useLoad, usePageMeta } from './usePublic';
import { Reveal } from './motion';

const SiteCollege = () => {
  const { slug } = useParams();
  const { loading, error, data } = useLoad(() => publicApi.college(slug), [slug]);
  usePageMeta(data?.name || 'College', data?.description || `${data?.name || 'College'} courses and fees.`);
  if (loading) return <p role="status">Loading…</p>;
  if (error === 'notfound') return <><h1>College not found</h1><p>This college is not available. <Link to="/site/colleges">See all colleges</Link>.</p></>;
  if (error) return <p className="site-error" role="alert">Could not load this college. Please try again.</p>;
  return (
    <>
      <h1>{data.name}</h1>
      <p className="site-muted">{[data.city, data.state, data.country].filter(Boolean).join(', ')}{data.accreditation ? ` · ${data.accreditation}` : ''}</p>
      {data.description && <p>{data.description}</p>}
      {data.website && <p><a href={data.website} target="_blank" rel="noreferrer noopener">College website</a></p>}
      {data.brochures.map((b) => <p key={b.id}><a className="site-btn secondary" href={publicApi.brochureUrl(b.url)}>Download brochure: {b.title}</a></p>)}
      <h2>Courses</h2>
      <div className="site-grid">
        {data.courses.map((c, i) => (
          <Reveal as="article" key={c.id} index={i} className="site-card link">
            <h3><Link to={`/site/courses/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted">{c.duration} · {rupees(c.fee_total)}</p>
          </Reveal>
        ))}
        {data.courses.length === 0 && <p className="site-muted">Courses will be listed soon.</p>}
      </div>
      <h2 style={{ marginTop: 32 }}>Ask about {data.name}</h2>
      <InquiryForm collegeSlug={data.slug} />
    </>
  );
};

export default SiteCollege;
