// Animation helpers for the public website (framer-motion). MotionConfig in PublicLayout honours "reduce motion".
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useInView, useMotionTemplate, useMotionValue, useReducedMotion } from 'framer-motion';

// Springs up when scrolled to. `index` staggers the cards of a row. A card that opens something also lifts and
// shows a light that follows the mouse.
export function Reveal({ as = 'div', index = 0, className = '', children, ...rest }) {
  const Tag = motion[as];
  const x = useMotionValue(-300);
  const y = useMotionValue(-300);
  const light = useMotionTemplate`radial-gradient(240px circle at ${x}px ${y}px, rgba(56, 189, 248, .16), transparent 70%)`;
  const card = className.includes('link');
  const follow = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    x.set(e.clientX - box.left);
    y.set(e.clientY - box.top);
  };
  return (
    <Tag className={className} initial={{ opacity: 0, y: 36, scale: 0.96 }} whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.15 }} transition={{ type: 'spring', stiffness: 110, damping: 16, delay: (index % 3) * 0.1 }}
      whileHover={card ? { y: -8, transition: { type: 'spring', stiffness: 320, damping: 18 } } : undefined}
      onMouseMove={card ? follow : undefined} {...rest}>
      {card && <motion.span className="site-light" aria-hidden="true" style={{ background: light }} />}
      {children}
    </Tag>
  );
}

// A heading that rises word by word (screen readers still hear one sentence).
export const Words = ({ text, ...rest }) => (
  <h1 {...rest}>
    {text.split(' ').map((word, i) => (
      <React.Fragment key={`${word}-${i}`}>
        <motion.span style={{ display: 'inline-block' }} initial={{ opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 120, damping: 14, delay: 0.1 + i * 0.07 }}>{word}</motion.span>{' '}
      </React.Fragment>
    ))}
  </h1>
);

// A number that counts up when it comes into view.
export function CountUp({ to }) {
  const ref = useRef(null);
  const seen = useInView(ref, { once: true });
  const still = useReducedMotion();
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!seen) return undefined;
    const run = animate(0, to, { duration: still ? 0 : 1.2, ease: 'easeOut', onUpdate: (n) => setValue(Math.round(n)) });
    return () => run.stop();
  }, [seen, to, still]);
  return <span ref={ref}>{value}</span>;
}

// Grey shimmering cards while a list loads.
export const CardSkeletons = ({ count = 3 }) => (
  <>{Array.from({ length: count }, (_, i) => <div key={i} className="site-card skeleton" aria-hidden="true" />)}</>
);

// The coloured square with the first letter, so cards are easy to tell apart.
export const Monogram = ({ name }) => (
  <span className="site-mono" aria-hidden="true" style={{ '--hue': [...name].reduce((n, c) => n + c.charCodeAt(0), 0) % 70 + 175 }}>
    {name.trim().charAt(0).toUpperCase()}
  </span>
);
