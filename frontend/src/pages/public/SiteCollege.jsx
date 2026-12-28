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
        {data.logo && <img className="college-logo" src={publicApi.fileUrl(data.logo)} alt={`${data.name} logo`} />}
        <p className="lead"><MapPin size={18} aria-hidden="true" /> {[data.city, data.state, data.country].filter(Boolean).join(', ')}{data.accreditation ? ` · ${data.accreditation}` : ''}</p>
        <div className="actions">
          {data.brochures.map((b) => <a key={b.id} className="btn" href={publicApi.fileUrl(b.url)}><Download size={18} aria-hidden="true" /> Download brochure: {b.title}</a>)}
          {data.website && <a className="btn ghost" href={data.website} target="_blank" rel="noreferrer noopener">College website <ExternalLink size={16} aria-hidden="true" /></a>}
        </div>
      </PageHead>
      {data.cover && <div className="wrap section"><img className="college-cover" src={publicApi.fileUrl(data.cover)} alt={`${data.name} campus`} /></div>}
      {data.description && <section className="wrap section"><Reveal as="p" className="statement">{data.description}</Reveal></section>}
      <section className="wrap section">
        <h2>Courses</h2>
        <div className="cards">
          {data.courses.map((c, i) => <CourseCard key={c.id} course={c} index={i} />)}
        </div>
        {data.courses.length === 0 && <p className="note">Courses will be listed soon.</p>}
      </section>
      {data.images.length > 0 && (
        <section className="wrap section">
          <h2>Campus photos</h2>
          <div className="gallery">
            {data.images.map((image, i) => (
              <Reveal as="figure" index={i} key={image.url}>
                <img src={publicApi.fileUrl(image.url)} alt={image.caption || `${data.name} photo ${i + 1}`} loading="lazy" />
                {image.caption && <figcaption>{image.caption}</figcaption>}
              </Reveal>
            ))}
          </div>
        </section>
      )}
      {(data.address || data.established_year || data.facilities.length > 0 || data.hostel_details) && (
        <section className="wrap section">
          <h2>About the campus</h2>
          {data.established_year && <p>Established in {data.established_year}.</p>}
          {data.address && <p className="lines">{data.address}</p>}
          {data.map_link && <p><a href={data.map_link} target="_blank" rel="noreferrer noopener">Open in maps <ExternalLink size={14} aria-hidden="true" /></a></p>}
          {data.facilities.length > 0 && <><h3>Facilities</h3><ul className="facilities">{data.facilities.map((f) => <li key={f} className="pill">{f}</li>)}</ul></>}
          {data.hostel_details && <><h3>Hostel</h3><p className="lines">{data.hostel_details}</p></>}
        </section>
      )}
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
