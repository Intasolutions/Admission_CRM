import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download, ExternalLink, MapPin } from 'lucide-react';
import { publicApi } from '../../api/public';
import InquiryForm from './InquiryForm';
import { useLoad, usePageMeta } from './usePublic';
import { CourseCard, PageHead, Reveal } from './ui';

const SiteCollege = () => {
  const { slug } = useParams();
  const { loading, error, data } = useLoad(() => publicApi.college(slug), [slug]);
  usePageMeta(data?.name || 'College', data?.description || `${data?.name || 'College'} courses and fees.`);
  if (loading) return <p role="status" className="wrap page-wait">Loading…</p>;
  if (error === 'notfound') return <PageHead title="College not found"><p className="lead">This college is not available. <Link to="/site/colleges">See all colleges</Link>.</p></PageHead>;
  if (error) return <p className="wrap page-wait error" role="alert">Could not load this college. Please try again.</p>;
  return (
    <>
      <PageHead eyebrow="College" title={data.name}>
        <p className="lead"><MapPin size={18} aria-hidden="true" /> {[data.city, data.state, data.country].filter(Boolean).join(', ')}{data.accreditation ? ` · ${data.accreditation}` : ''}</p>
        <div className="actions">
          {data.brochures.map((b) => <a key={b.id} className="btn" href={publicApi.brochureUrl(b.url)}><Download size={18} aria-hidden="true" /> Download brochure: {b.title}</a>)}
          {data.website && <a className="btn ghost" href={data.website} target="_blank" rel="noreferrer noopener">College website <ExternalLink size={16} aria-hidden="true" /></a>}
        </div>
      </PageHead>
      {data.description && <section className="wrap section"><Reveal as="p" className="statement">{data.description}</Reveal></section>}
      <section className="wrap section">
        <h2>Courses</h2>
        <div className="cards">
          {data.courses.map((c, i) => <CourseCard key={c.id} course={c} index={i} />)}
        </div>
        {data.courses.length === 0 && <p className="note">Courses will be listed soon.</p>}
      </section>
      <section className="wrap section">
        <Reveal className="ask">
          <div><h2>Ask about {data.name}</h2><p>Leave your number and a counselor will call you back.</p></div>
          <InquiryForm collegeSlug={data.slug} />
        </Reveal>
      </section>
    </>
  );
};

export default SiteCollege;
