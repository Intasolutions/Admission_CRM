import React, { Suspense } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { MotionConfig, motion, useScroll, useSpring } from 'framer-motion';
import { useCompare } from './usePublic';
import { BRAND_NAME } from '../../constants/brand';
import './public.css';

const PublicLayout = () => {
  const { slugs } = useCompare();
  const { pathname } = useLocation();
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 140, damping: 24 });
  const nav = ({ isActive }) => (isActive ? 'active' : undefined);
  return (
    <MotionConfig reducedMotion="user">
    <div className="site">
      <motion.div className="site-progress" aria-hidden="true" style={{ scaleX: progress }} />
      <header className="site-header">
        <div className="inner">
          <Link to="/site" className="site-brand"><img src="/img/logo-192.png" alt="" width="36" height="36" /> {BRAND_NAME}</Link>
          <nav className="site-nav" aria-label="Website">
            <NavLink to="/site" end className={nav}>Home</NavLink>
            <NavLink to="/site/colleges" className={nav}>Colleges</NavLink>
            <NavLink to="/site/courses" className={nav}>Courses</NavLink>
            <NavLink to="/site/compare" className={nav}>Compare{slugs.length ? ` (${slugs.length})` : ''}</NavLink>
          </nav>
          <div className="site-logins">
            <Link to="/login?portal=student">Student login</Link>
            <Link to="/login?portal=partner">Partner login</Link>
          </div>
        </div>
      </header>
      <main className="site-main"><Suspense fallback={<p role="status">Loading…</p>}><motion.div key={pathname} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: 'easeOut' }}><Outlet /></motion.div></Suspense></main>
      <footer className="site-footer">
        © {BRAND_NAME} · <Link to="/login" style={{ color: '#93c5fd' }}>Staff login</Link>
      </footer>
    </div>
    </MotionConfig>
  );
};

export default PublicLayout;
