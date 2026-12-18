import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { publicApi, rupees } from '../../api/public';
import InquiryForm from './InquiryForm';
import { useCompare, useLoad, usePageMeta } from './usePublic';

const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const SiteCourse = () => {
  const { slug } = useParams();
  const { slugs, toggle, full } = useCompare();
  const { loading, error, data } = useLoad(() => publicApi.course(slug), [slug]);
  usePageMeta(data ? `${data.name} at ${data.college?.name}` : 'Course', data?.description || (data ? `${data.name}: fees, eligibility and intakes.` : ''));
  if (loading) return <p role="status">Loading…</p>;
  if (error === 'notfound') return <><h1>Course not found</h1><p>This course is not available. <Link to="/site/courses">See all courses</Link>.</p></>;
  if (error) return <p className="site-error" role="alert">Could not load this course. Please try again.</p>;
  return (
    <>
      <h1>{data.name}</h1>
      {data.college && <p className="site-muted"><Link to={`/site/colleges/${data.college.slug}`}>{data.college.name}</Link>{data.college.city ? `, ${data.college.city}` : ''}</p>}
      <div className="site-grid" style={{ marginBottom: 16 }}>
        <div className="site-card"><div className="site-muted">Total fee</div><strong style={{ fontSize: 22 }}>{rupees(data.fee_total)}</strong></div>
        <div className="site-card"><div className="site-muted">Duration</div><strong>{data.duration || '—'}</strong></div>
      </div>
      {data.description && <><h2>About the course</h2><p>{data.description}</p></>}
      {data.eligibility && <><h2>Eligibility</h2><p>{data.eligibility}</p></>}
      {data.fee_structure && <><h2>Fee structure</h2><p style={{ whiteSpace: 'pre-wrap' }}>{data.fee_structure}</p></>}
      {data.intakes.length > 0 && (
        <>
          <h2>Intakes</h2>
          <div className="site-table-wrap"><table><thead><tr><th>Intake</th><th>Starts</th><th>Apply by</th></tr></thead>
            <tbody>{data.intakes.map((i) => <tr key={i.label}><td>{i.label}</td><td>{fmt(i.start_date)}</td><td>{fmt(i.application_deadline)}</td></tr>)}</tbody></table></div>
        </>
      )}
      <p style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {data.brochures.map((b) => <a key={b.id} className="site-btn secondary" href={publicApi.brochureUrl(b.url)}>Download brochure: {b.title}</a>)}
        <button type="button" className="site-btn secondary" onClick={() => toggle(data.slug)} disabled={!slugs.includes(data.slug) && full}>
          {slugs.includes(data.slug) ? 'Remove from comparison' : 'Add to comparison'}
        </button>
      </p>
      <h2 style={{ marginTop: 32 }}>Ask about this course</h2>
      <InquiryForm courseSlug={data.slug} questions={data.inquiry_questions || []} />
    </>
  );
};

export default SiteCourse;
