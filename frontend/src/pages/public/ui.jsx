// Building blocks of the public website: motion (framer-motion + lenis), cards and small pieces.
// MotionConfig in PublicLayout and the checks below honour "reduce motion".
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { animate, motion, useInView, useMotionValue, useReducedMotion, useSpring, useTransform } from 'framer-motion';
import { ArrowUpRight, Check, Clock, MapPin, Plus } from 'lucide-react';
import { publicApi, rupees } from '../../api/public';
import { EASE, plural, tone } from './kit';

export function Reveal({ as = 'div', index = 0, y = 48, children, ...rest }) {
  const Tag = motion[as];
  return (
    <Tag initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.8, ease: EASE, delay: (index % 4) * 0.08 }} {...rest}>
      {children}
    </Tag>
  );
}

// A headline whose words slide up out of a mask. `accent` words are set in the accent style.
export function Headline({ as = 'h1', text, accent = [], className = '' }) {
  const Tag = as;
  return (
    <Tag className={className}>
      {text.split(' ').map((word, i) => (
        <React.Fragment key={`${word}-${i}`}>
          <span className="mask">
            <motion.span className={accent.includes(word) ? 'word accent' : 'word'} initial={{ y: '110%' }} animate={{ y: 0 }}
              transition={{ duration: 0.9, ease: EASE, delay: 0.08 + i * 0.07 }}>{word}</motion.span>
          </span>{' '}
        </React.Fragment>
      ))}
    </Tag>
  );
}

export function CountUp({ to }) {
  const ref = useRef(null);
  const seen = useInView(ref, { once: true });
  const still = useReducedMotion();
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!seen) return undefined;
    const run = animate(0, to, { duration: still ? 0 : 1.4, ease: 'easeOut', onUpdate: (n) => setValue(Math.round(n)) });
    return () => run.stop();
  }, [seen, to, still]);
  return <span ref={ref}>{value}</span>;
}

// An endless ribbon of words. Decoration only (the same things are listed properly elsewhere on the page).
export const Marquee = ({ items }) => (items.length === 0 ? null : (
  <div className="marquee" aria-hidden="true">
    <div className="track">
      {[0, 1].map((copy) => (
        <div key={copy}>{[...items, ...items].map((item, i) => <span key={i}>{item}<i>✦</i></span>)}</div>
      ))}
    </div>
  </div>
));

// Leans towards the mouse.
export function Tilt({ className = '', children, ...rest }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateY = useSpring(useTransform(x, [-0.5, 0.5], [-9, 9]), { stiffness: 150, damping: 15 });
  const rotateX = useSpring(useTransform(y, [-0.5, 0.5], [9, -9]), { stiffness: 150, damping: 15 });
  const move = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    x.set((e.clientX - box.left) / box.width - 0.5);
    y.set((e.clientY - box.top) / box.height - 0.5);
  };
  return (
    <motion.div className={className} style={{ rotateX, rotateY, transformPerspective: 900 }} onMouseMove={move}
      onMouseLeave={() => { x.set(0); y.set(0); }} {...rest}>
      {children}
    </motion.div>
  );
}

export function CollegeCard({ college, index }) {
  return (
    <Reveal as="article" index={index} className={`card college ${tone(index)}`}>
      {college.cover
        ? <img className="card-cover" src={publicApi.fileUrl(college.cover)} alt="" loading="lazy" />
        : <span className="letter" aria-hidden="true">{college.name.charAt(0)}</span>}
      <p className="eyebrow"><MapPin size={14} aria-hidden="true" /> {[college.city, college.state].filter(Boolean).join(', ') || college.country}</p>
      <h3><Link to={`/site/colleges/${college.slug}`}>{college.name}</Link></h3>
      {college.accreditation && <p className="note">{college.accreditation}</p>}
      <div className="card-foot">
        <span className="pill">{plural(college.course_count ?? 0, 'course')}</span>
        <span className="go" aria-hidden="true"><ArrowUpRight size={20} /></span>
      </div>
    </Reveal>
  );
}

export function CourseCard({ course, index, compare }) {
  const chosen = compare?.slugs.includes(course.slug);
  return (
    <Reveal as="article" index={index} className={`card course${chosen ? ' chosen' : ''}`}>
      <div className={`card-band ${tone(index)}`}>
        {course.duration && <span className="pill"><Clock size={13} aria-hidden="true" /> {course.duration}</span>}
        <span className="go" aria-hidden="true"><ArrowUpRight size={20} /></span>
      </div>
      <h3><Link to={`/site/courses/${course.slug}`}>{course.name}</Link></h3>
      <p className="note">{course.college?.name}{course.college?.city ? `, ${course.college.city}` : ''}</p>
      {course.university && <p className="note">{course.university.name}</p>}
      <div className="card-foot">
        <div className="fee"><small>Total fee</small><strong>{rupees(course.fee_total)}</strong></div>
        {compare && (
          <label className="pick">
            <input type="checkbox" checked={chosen} disabled={!chosen && compare.full} onChange={() => compare.toggle(course.slug)} />
            <span aria-hidden="true">{chosen ? <Check size={14} /> : <Plus size={14} />}</span>
            Compare
          </label>
        )}
      </div>
    </Reveal>
  );
}

export const Skeletons = ({ count = 3 }) => (
  <>{Array.from({ length: count }, (_, i) => <div key={i} className="card skeleton" aria-hidden="true" />)}</>
);

// The dark title block on top of the inner pages.
export const PageHead = ({ eyebrow, title, text, children }) => (
  <header className="page-head">
    <div className="wrap">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <Headline text={title} />
      {text && <p className="lead">{text}</p>}
      {children}
    </div>
  </header>
);
