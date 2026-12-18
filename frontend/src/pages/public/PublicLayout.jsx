import React, { Suspense } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useCompare } from './usePublic';
import { BRAND_NAME } from '../../constants/brand';
import './public.css';

const PublicLayout = () => {
  const { slugs } = useCompare();
  const nav = ({ isActive }) => (isActive ? 'active' : undefined);
  return (
    <div className="site">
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
      <main className="site-main"><Suspense fallback={<p role="status">Loading…</p>}><Outlet /></Suspense></main>
      <footer className="site-footer">
        © {BRAND_NAME} · <Link to="/login" style={{ color: '#93c5fd' }}>Staff login</Link>
      </footer>
    </div>
  );
};

export default PublicLayout;
