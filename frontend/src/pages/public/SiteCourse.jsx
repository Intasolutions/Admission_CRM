import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowDown, Check, Download, Plus } from 'lucide-react';
import { publicApi, rupees } from '../../api/public';
import InquiryForm from './InquiryForm';
import { useCompare, useLoad, usePageMeta } from './usePublic';
import { PageHead, Reveal } from './ui';

const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

const SiteCourse = () => {
  const { slug } = useParams();
  const { slugs, toggle, full } = useCompare();
  const { loading, error, data } = useLoad(() => publicApi.course(slug), [slug]);
  usePageMeta(data ? `${data.name} at ${data.college?.name}` : 'Course', data?.description || (data ? `${data.name}: fees, eligibility and intakes.` : ''));
  if (loading) return <p role="status" className="wrap page-wait">Loading…</p>;
  if (error === 'notfound') return <PageHead title="Course not found"><p className="lead">This course is not available. <Link to="/site/courses">See all courses</Link>.</p></PageHead>;
  if (error) return <p className="wrap page-wait error" role="alert">Could not load this course. Please try again.</p>;
  const chosen = slugs.includes(data.slug);
  const sections = [['About the course', data.description], ['Eligibility', data.eligibility], [data.fee_table ? 'Fee notes' : 'Fee structure', data.fee_structure]].filter(([, text]) => text);
  return (
    <>
      <PageHead eyebrow="Course" title={data.name}>
        {data.college && <p className="lead"><Link to={`/site/colleges/${data.college.slug}`}>{data.college.name}</Link>{data.college.city ? `, ${data.college.city}` : ''}</p>}
      </PageHead>
      <div className="wrap course-layout">
        <aside className="summary">
          <small>Total fee</small>
          <strong className="big">{rupees(data.fee_total)}</strong>
          <small>Duration</small>
          <strong>{data.duration || '—'}</strong>
          {data.university && <><small>University</small><strong>{data.university.name}</strong></>}
          <a className="btn jump" href="#ask">Ask about it <ArrowDown size={18} aria-hidden="true" /></a>
          <button type="button" className="btn ghost" onClick={() => toggle(data.slug)} disabled={!chosen && full}>
            {chosen ? <Check size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />} {chosen ? 'Remove from comparison' : 'Add to comparison'}
          </button>
          {data.brochures.map((b) => <a key={b.id} className="btn ghost" href={publicApi.fileUrl(b.url)}><Download size={18} aria-hidden="true" /> Download brochure: {b.title}</a>)}
        </aside>
        <div>
          {sections.map(([title, text]) => (
            <Reveal as="section" key={title} className="block"><h2>{title}</h2><p>{text}</p></Reveal>
          ))}
          {data.fee_table && (
            <Reveal as="section" className="block">
              <h2>Fees</h2>
              <div className="table-wrap"><table aria-label="Fees">
                <thead><tr><th scope="col">Fee item</th>{data.fee_table.periods.map((p) => <th key={p} scope="col">{p}</th>)}</tr></thead>
                <tbody>
                  {data.fee_table.items.map((item) => (
                    <tr key={item.name}><th scope="row">{item.name}{item.optional ? ' (optional)' : ''}</th>{item.amounts.map((a, i) => <td key={i}>{Number(a) ? rupees(a) : '—'}</td>)}</tr>
                  ))}
                  <tr className="total"><th scope="row">Total</th>{data.fee_table.period_totals.map((a, i) => <td key={i}>{rupees(a)}</td>)}</tr>
                </tbody>
              </table></div>
              <p className="note">Course total {rupees(data.fee_table.total)}. Optional items are not included.</p>
            </Reveal>
          )}
          {data.intakes.length > 0 && (
            <Reveal as="section" className="block">
              <h2>Intakes</h2>
              <div className="table-wrap"><table><thead><tr><th>Intake</th><th>Starts</th><th>Apply by</th></tr></thead>
                <tbody>{data.intakes.map((i) => <tr key={i.label}><td>{i.label}</td><td>{fmt(i.start_date)}</td><td>{fmt(i.application_deadline)}</td></tr>)}</tbody></table></div>
            </Reveal>
          )}
          <Reveal as="section" className="ask single" id="ask">
            <div><h2>Ask about this course</h2><p>Leave your number and a counselor will call you back.</p></div>
            <InquiryForm courseSlug={data.slug} questions={data.inquiry_questions || []} />
          </Reveal>
        </div>
      </div>
      <div className="ask-bar">
        <strong>{rupees(data.fee_total)}</strong>
        <a className="btn" href="#ask">Ask a counselor</a>
      </div>
    </>
  );
};

export default SiteCourse;
