import React, { Suspense, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { MotionConfig, motion, useScroll, useSpring } from 'framer-motion';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/plus-jakarta-sans';
import { useCompare } from './usePublic';
import { useSmoothScroll } from './kit';
import { BRAND_NAME } from '../../constants/brand';
import './public.css';

const PublicLayout = () => {
  const { slugs } = useCompare();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 140, damping: 24 });
  useSmoothScroll();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);

  const links = [['/site', 'Home'], ['/site/colleges', 'Colleges'], ['/site/courses', 'Courses'], ['/site/compare', `Compare${slugs.length ? ` (${slugs.length})` : ''}`]];
  return (
    <MotionConfig reducedMotion="user">
      <div className="site">
        <motion.div className="progress" aria-hidden="true" style={{ scaleX: progress }} />
        <motion.header className="nav" initial={{ y: -80 }} animate={{ y: 0 }} transition={{ type: 'spring', stiffness: 120, damping: 18 }}>
          <Link to="/site" className="brand" onClick={() => setOpen(false)}><img src="/img/logo-192.png" alt="" width="34" height="34" /> {BRAND_NAME}</Link>
          <button type="button" className="menu-btn" aria-expanded={open} aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
            {open ? <X size={20} /> : <Menu size={20} />}
          </button>
          {/* choosing a link closes the phone menu */}
          <div className={`nav-body${open ? ' open' : ''}`} onClickCapture={() => setOpen(false)}>
            <nav aria-label="Website">
              {links.map(([to, label]) => (
                <NavLink key={to} to={to} end={to === '/site'} className={({ isActive }) => (isActive ? 'active' : undefined)}>
                  {({ isActive }) => (
                    <>
                      {isActive && <motion.span layoutId="nav-pill" className="nav-pill" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                      <span>{label}</span>
                    </>
                  )}
                </NavLink>
              ))}
            </nav>
            <div className="logins">
              <Link to="/login?portal=student">Student login</Link>
              <Link to="/login?portal=partner" className="solid">Partner login</Link>
            </div>
          </div>
        </motion.header>

        <main className="main">
          <Suspense fallback={<p role="status" className="wrap page-wait">Loading…</p>}>
            <motion.div key={pathname} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5 }}><Outlet /></motion.div>
          </Suspense>
        </main>

        <footer className="footer">
          <div className="wrap">
            <div className="footer-top">
              <p>Find a course.<br />Get your seat.</p>
              <Link to="/site/courses" className="btn light">Browse courses <ArrowUpRight size={18} aria-hidden="true" /></Link>
            </div>
            <div className="footer-name" aria-hidden="true">{BRAND_NAME}</div>
            <div className="footer-bottom">
              <span>© {BRAND_NAME}</span>
              <Link to="/site/colleges">All colleges</Link>
              <Link to="/login">Staff login</Link>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
};

export default PublicLayout;
