import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Lock, User } from 'lucide-react';
import { BRAND_NAME } from '../constants/brand';

// Only same-site paths are allowed as a post-login destination.
const safePath = (value) =>
  typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/login')
    ? value
    : null;

const Login = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const from = location.state?.from;
  const fromPath = from ? `${from.pathname || ''}${from.search || ''}` : null;
  const destination = safePath(fromPath) || safePath(searchParams.get('next')) || '/';

  if (user) return <Navigate to={destination} replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    const success = await login(username.trim(), password);
    if (success) {
      navigate(destination, { replace: true });
    } else {
      setSubmitting(false);
      setError('Invalid username or password');
    }
  };

  const labelStyle = { display: 'block', marginBottom: '8px', fontSize: '14px', color: '#475569', fontWeight: 500 };
  const iconStyle = { position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#475569', pointerEvents: 'none' };
  const inputStyle = { paddingLeft: '40px', fontSize: '16px' };

  return (
    <main style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'radial-gradient(circle at top right, #1e293b, #0f172a)',
      padding: '20px'
    }}>
      <div
        className="glass-card"
        style={{ width: '100%', maxWidth: '400px', padding: 'clamp(24px, 5vw, 40px)' }}
      >
        <div style={{ textAlign: 'center', marginBottom: '32px' }}>
          <img
            src="/img/logo.webp"
            alt={BRAND_NAME}
            width="112"
            height="96"
            style={{ margin: '0 auto 16px', display: 'block' }}
          />
          <h1 style={{ fontSize: '20px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>Sign in</h1>
          <p style={{ color: '#475569' }}>
            {{ partner: 'Referral partner login', student: 'Student login: your username is your phone number' }[searchParams.get('portal')] || 'Welcome back, please log in to continue'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            style={{
              padding: '12px',
              background: '#fef2f2',
              border: '1px solid #dc2626',
              borderRadius: '8px',
              color: '#dc2626',
              marginBottom: '20px',
              fontSize: '14px'
            }}
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} aria-busy={submitting}>
          <div style={{ marginBottom: '20px' }}>
            <label htmlFor="login-username" style={labelStyle}>Username</label>
            <div style={{ position: 'relative' }}>
              <User size={18} style={iconStyle} aria-hidden="true" />
              <input
                id="login-username"
                name="username"
                type="text"
                className="glass-input"
                style={inputStyle}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                aria-invalid={Boolean(error)}
              />
            </div>
          </div>

          <div style={{ marginBottom: '32px' }}>
            <label htmlFor="login-password" style={labelStyle}>Password</label>
            <div style={{ position: 'relative' }}>
              <Lock size={18} style={iconStyle} aria-hidden="true" />
              <input
                id="login-password"
                name="password"
                type="password"
                className="glass-input"
                style={inputStyle}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                aria-invalid={Boolean(error)}
              />
            </div>
          </div>

          <button
            type="submit"
            className="btn-primary"
            disabled={submitting}
            style={{ width: '100%', padding: '14px', opacity: submitting ? 0.7 : 1, cursor: submitting ? 'wait' : 'pointer' }}
          >
            {submitting ? 'Signing in…' : 'Sign In'}
          </button>
        </form>
      </div>
    </main>
  );
};

export default Login;
