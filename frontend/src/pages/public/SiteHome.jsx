import React, { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion, useScroll, useTransform } from 'framer-motion';
import { ArrowRight, ArrowUpRight, GitCompareArrows, PhoneCall, Search } from 'lucide-react';
import { publicApi, rupees } from '../../api/public';
import { useLoad, usePageMeta } from './usePublic';
import { CollegeCard, CountUp, CourseCard, Headline, Marquee, Reveal, Skeletons, Tilt } from './ui';
import { EASE, tone } from './kit';

const STEPS = [
  ['Search', 'Look up courses by name, city or what you can spend. Fees, eligibility and intake dates are on the page.', Search],
  ['Compare', 'Put up to four courses side by side and see the differences at a glance.', GitCompareArrows],
  ['Talk to us', 'Ask for a call back. A counselor guides you from application to seat confirmation.', PhoneCall],
];

const SiteHome = () => {
  usePageMeta('Find your college and course', 'Browse colleges, compare courses and fees, and talk to an admission counselor for free.');
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const { data: colleges } = useLoad(() => publicApi.colleges(), []);
  const { data: courses } = useLoad(() => publicApi.courses(), []);
  const { data: cities } = useLoad(() => publicApi.cities(), []);
  const hero = useRef(null);
  const { scrollYProgress } = useScroll({ target: hero, offset: ['start start', 'end start'] });
  const lift = useTransform(scrollYProgress, [0, 1], [0, -140]);
  const sink = useTransform(scrollYProgress, [0, 1], [0, 90]);
  const go = (e) => { e.preventDefault(); navigate(`/site/courses?q=${encodeURIComponent(q)}`); };
  // Only real catalog data is shown; nothing is made up for decoration
  const stats = [['Colleges', colleges?.length], ['Courses', courses?.length], ['Cities', cities?.length]].filter(([, n]) => n > 0);
  const stack = (courses || []).slice(0, 3);

  return (
    <>
      <section className="hero" ref={hero}>
        <div className="wrap hero-grid">
          <div>
            <Headline text="Find the right college and course" accent={['right']} />
            <motion.div initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5, duration: 0.8, ease: EASE }}>
              <p className="lead">Compare fees, eligibility and intakes. Our counselors guide you from application to seat confirmation.</p>
              <form className="search" onSubmit={go} role="search">
                <Search size={20} aria-hidden="true" />
                <input aria-label="Search courses" placeholder="Try Nursing, MBA, Computer Science…" value={q} onChange={(e) => setQ(e.target.value)} />
                <button type="submit" className="btn">Search</button>
              </form>
              {cities?.length > 0 && (
                <p className="quick">
                  <span>Popular cities</span>
                  {cities.slice(0, 4).map((c) => <Link key={c} to={`/site/courses?city=${encodeURIComponent(c)}`}>{c}</Link>)}
                </p>
              )}
            </motion.div>
          </div>

          <div className="stack">
            <motion.div className="sun" aria-hidden="true" style={{ y: sink }} animate={{ scale: [1, 1.08, 1] }} transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }} />
            <motion.div style={{ y: lift }} className="stack-cards">
              {stack.map((c, i) => (
                <motion.div key={c.id} className={`float f${i}`} initial={{ opacity: 0, y: 80, rotate: 0 }} animate={{ opacity: 1, y: 0, rotate: [-7, 4, -3][i] }}
                  transition={{ delay: 0.4 + i * 0.15, type: 'spring', stiffness: 90, damping: 14 }}>
                  <motion.div animate={{ y: [0, -10, 0] }} transition={{ duration: 4 + i, repeat: Infinity, ease: 'easeInOut' }}>
                    <Tilt>
                      <Link to={`/site/courses/${c.slug}`} className={`float-card ${tone(i)}`}>
                        <small>{c.college?.city}</small>
                        <strong>{c.name}</strong>
                        <em>{rupees(c.fee_total)}</em>
                      </Link>
                    </Tilt>
                  </motion.div>
                </motion.div>
              ))}
            </motion.div>
          </div>
        </div>
      </section>

      <Marquee items={[...(colleges || []).map((c) => c.name), ...(cities || [])]} />

      {stats.length > 0 && (
        <section className="wrap stats">
          {stats.map(([label, n], i) => (
            <Reveal key={label} index={i} className={`stat ${tone(i)}`}><strong><CountUp to={n} /></strong><span>{label}</span></Reveal>
          ))}
        </section>
      )}

      <section className="wrap section steps">
        <div className="steps-title">
          <p className="eyebrow">How it works</p>
          <h2>Three steps to your seat</h2>
        </div>
        <ol>
          {STEPS.map(([title, text, Icon], i) => (
            <Reveal as="li" key={title} className={`step ${tone(i + 1)}`} style={{ top: `${110 + i * 22}px` }}>
              <span className="num" aria-hidden="true">0{i + 1}</span>
              <Icon size={30} aria-hidden="true" />
              <h3>{title}</h3>
              <p>{text}</p>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="wrap section">
        <div className="section-head">
          <Reveal><p className="eyebrow">Where you could study</p><h2>Featured colleges</h2></Reveal>
          <Link to="/site/colleges" className="more">All colleges <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
        <div className="cards rail">
          {!colleges && <Skeletons />}
          {(colleges || []).slice(0, 6).map((c, i) => <CollegeCard key={c.id} college={c} index={i} />)}
        </div>
        {colleges && colleges.length === 0 && <p className="note">Colleges will appear here soon.</p>}
      </section>

      <section className="wrap section">
        <div className="section-head">
          <Reveal><p className="eyebrow">What you could study</p><h2>Popular courses</h2></Reveal>
          <Link to="/site/courses" className="more">All courses <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
        <div className="cards rail">
          {!courses && <Skeletons />}
          {(courses || []).slice(0, 6).map((c, i) => <CourseCard key={c.id} course={c} index={i} />)}
        </div>
      </section>

      <section className="wrap section">
        <Reveal className="cta">
          <h2>Not sure which course fits you?</h2>
          <p>Pick a course and ask for a call back. A counselor will help you decide.</p>
          <Link className="btn dark" to="/site/courses">Browse all courses <ArrowUpRight size={18} aria-hidden="true" /></Link>
        </Reveal>
      </section>
    </>
  );
};

export default SiteHome;
