import React, { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { LogOut } from 'lucide-react';

// The simple frame outside users (partners, students) see: no staff menus, just their own pages.
const PortalShell = ({ title, links, user, logout }) => (
  <div style={{ minHeight: '100vh', background: 'var(--bg-primary, #f8fafc)' }}>
    <header style={{ background: '#172554', color: '#fff' }}>
      <div style={{ maxWidth: 1000, margin: '0 auto', padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 18, marginRight: 'auto' }}>{title}</strong>
        <nav aria-label={title} style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} style={({ isActive }) => ({ color: '#fff', textDecoration: 'none', borderBottom: `2px solid ${isActive ? '#38bdf8' : 'transparent'}`, padding: '4px 2px' })}>{l.label}</NavLink>
          ))}
        </nav>
        <span style={{ fontSize: 14 }}>{user.username}</span>
        <button type="button" onClick={logout} aria-label="Log out" className="btn-secondary" style={{ padding: '6px 10px' }}><LogOut size={16} aria-hidden="true" /> Log out</button>
      </div>
    </header>
    <main style={{ maxWidth: 1000, margin: '0 auto', padding: '24px 16px 48px', boxSizing: 'border-box' }}>
      <Suspense fallback={<p role="status">Loading…</p>}><Outlet /></Suspense>
    </main>
  </div>
);

export default PortalShell;
