import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight, GitCompareArrows, GraduationCap, MapPin, PhoneCall, Search } from 'lucide-react';
import { publicApi } from '../../api/public';
import { useLoad, usePageMeta } from './usePublic';
import { CardSkeletons, CountUp, Monogram, Reveal, Words } from './motion';

const SiteHome = () => {
  usePageMeta('Find your college and course', 'Browse colleges, compare courses and fees, and talk to an admission counselor for free.');
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data: colleges } = useLoad(() => publicApi.colleges(), []);
  const { data: courses } = useLoad(() => publicApi.courses(), []);
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const { scrollY } = useScroll();
  const drift = useTransform(scrollY, [0, 500], [0, 120]);    // the shapes behind the heading move slower than the page
  const rise = useTransform(scrollY, [0, 500], [0, -90]);
  const go = (e) => { e.preventDefault(); navigate(`/site/courses?q=${encodeURIComponent(q)}`); };
  // Only real numbers from the catalog; nothing is shown until there is something to count
  const stats = [['Colleges', colleges?.length], ['Courses', courses?.length], ['Cities', cities?.length]].filter(([, n]) => n > 0);
  const steps = [
    ['Search', 'Find courses by name, city or fee.', Search],
    ['Compare', 'Put up to four courses side by side.', GitCompareArrows],
    ['Talk to us', 'Ask for a call back and a counselor guides you.', PhoneCall],
  ];
  return (
    <>
      <section className="site-hero">
        <motion.div className="site-shapes" aria-hidden="true" style={{ y: drift }}>
          <span className="blob one" /><span className="blob two" /><span className="blob three" />
        </motion.div>
        <motion.div className="site-cap" aria-hidden="true" style={{ y: rise }}>
          <motion.div animate={{ y: [0, -16, 0], rotate: [-6, 4, -6] }} transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}>
            <GraduationCap size={190} strokeWidth={1} />
          </motion.div>
        </motion.div>
        <Words text="Find the right college and course" />
        <p>Compare fees, eligibility and intakes. Our counselors guide you from application to seat confirmation.</p>
        <form className="site-search" onSubmit={go} role="search">
          <input aria-label="Search courses" placeholder="Search a course or college, e.g. Nursing" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="site-btn" type="submit">Search</button>
        </form>
        {stats.length > 0 && (
          <dl className="site-stats">
            {stats.map(([label, n]) => <div key={label}><dt>{label}</dt><dd><CountUp to={n} /></dd></div>)}
          </dl>
        )}
      </section>

      <div className="site-steps">
        {steps.map(([title, text, Icon], i) => (
          <Reveal key={title} index={i} className="site-step site-card">
            <motion.span aria-hidden="true" whileHover={{ rotate: 12, scale: 1.12 }}><Icon size={20} /></motion.span>
            <div><strong>{title}</strong><p>{text}</p></div>
          </Reveal>
        ))}
      </div>

      <h2>Featured colleges</h2>
      <div className="site-grid">
        {!colleges && <CardSkeletons />}
        {(colleges || []).slice(0, 6).map((c, i) => (
          <Reveal as="article" key={c.id} index={i} className="site-card link">
            <Monogram name={c.name} />
            <h3><Link to={`/site/colleges/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted"><MapPin size={14} aria-hidden="true" /> {[c.city, c.state].filter(Boolean).join(', ')}</p>
            <span className="site-badge">{c.course_count} course{c.course_count === 1 ? '' : 's'}</span>
          </Reveal>
        ))}
        {colleges && colleges.length === 0 && <p className="site-muted">Colleges will appear here soon.</p>}
      </div>
      <h2>Popular courses</h2>
      <div className="site-grid">
        {!courses && <CardSkeletons />}
        {(courses || []).slice(0, 6).map((c, i) => (
          <Reveal as="article" key={c.id} index={i} className="site-card link">
            <Monogram name={c.name} />
            <h3><Link to={`/site/courses/${c.slug}`}>{c.name}</Link></h3>
            <p className="site-muted"><GraduationCap size={14} aria-hidden="true" /> {c.college?.name}</p>
            <ArrowRight className="site-arrow" size={18} aria-hidden="true" />
          </Reveal>
        ))}
      </div>

      <Reveal className="site-cta">
        <h2>Not sure which course fits you?</h2>
        <p>Pick a course and ask for a call back. A counselor will help you decide.</p>
        <Link className="site-btn secondary" to="/site/courses">Browse all courses</Link>
      </Reveal>
    </>
  );
};

export default SiteHome;
