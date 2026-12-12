import { useState, useEffect, useRef, useCallback } from 'react';
import { Link as RouterLink, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  ShieldCheck,
  Link as LinkIcon,
  FileImage,
  Film,
  Volume2,
  History,
  LogOut,
  LogIn,
  User,
  Activity,
  Menu,
  X,
} from 'lucide-react';
import { useApiHealth } from '../hooks/useApiHealth';
import { isGuestUser } from '../utils/authSession';
import './Navbar.css';

const NAV_ITEMS = [
  { to: '/dashboard', label: 'Overview', Icon: LayoutDashboard, end: true },
  { to: '/scan-link', label: 'Check link', Icon: LinkIcon },
  { to: '/verify-image', label: 'Check image', Icon: FileImage },
  { to: '/verify-video', label: 'Check video', Icon: Film },
  { to: '/audio-verify', label: 'Check audio', Icon: Volume2 },
  { to: '/history', label: 'Scan history', Icon: History },
];

function getHealthBadge(state) {
  switch (state) {
    case 'reachable':
      return { label: 'API reachable', tone: 'ok' };
    case 'degraded':
      return { label: 'API degraded', tone: 'warn' };
    case 'unavailable':
      return { label: 'API unavailable', tone: 'down' };
    case 'checking':
      return { label: 'API: checking…', tone: 'neutral' };
    default:
      return { label: 'API status: unknown', tone: 'neutral' };
  }
}

export default function Navbar({ onLogout, user }) {
  const { state: healthState } = useApiHealth();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileOpen, setMobileOpen] = useState(false);
  const triggerRef = useRef(null);
  const drawerCloseRef = useRef(null);

  const guest = isGuestUser(user);
  const badge = getHealthBadge(healthState);

  const closeMobile = useCallback(({ restoreFocus = false } = {}) => {
    setMobileOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        triggerRef.current?.focus();
      });
    }
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    drawerCloseRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMobile({ restoreFocus: true });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen, closeMobile]);

  const handleSignInClick = () => {
    closeMobile();
    navigate('/login', { state: { from: `${location.pathname}${location.search || ''}` } });
  };

  const handleLogoutClick = () => {
    closeMobile();
    if (onLogout) onLogout();
  };

  return (
    <>
      <div className="mobile-top-bar">
        <RouterLink to="/" className="mobile-brand" onClick={() => closeMobile()}>
          <ShieldCheck className="brand-logo" size={20} aria-hidden="true" />
          <span className="brand-text">
            Shield<span className="brand-highlight">.AI</span>
          </span>
        </RouterLink>
        <button
          ref={triggerRef}
          type="button"
          className="mobile-menu-btn"
          onClick={() => (mobileOpen ? closeMobile({ restoreFocus: true }) : setMobileOpen(true))}
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls="primary-sidebar-nav"
        >
          {mobileOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {mobileOpen && (
        <div
          className="mobile-backdrop"
          onClick={() => closeMobile({ restoreFocus: true })}
          aria-hidden="true"
        />
      )}

      <nav
        id="primary-sidebar-nav"
        aria-label="Console navigation"
        className={`navbar-container ${mobileOpen ? 'mobile-drawer-open' : ''}`}
      >
        <div className="navbar-header-row">
          <RouterLink
            to="/"
            className="navbar-brand"
            onClick={() => closeMobile()}
          >
            <div className="brand-icon-wrapper">
              <ShieldCheck className="brand-logo" size={22} aria-hidden="true" />
            </div>
            <div className="brand-text-block">
              <span className="brand-text">
                Shield<span className="brand-highlight">.AI</span>
              </span>
              <span className="brand-version">Security Console</span>
            </div>
          </RouterLink>

          <button
            ref={drawerCloseRef}
            type="button"
            className="mobile-drawer-close"
            onClick={() => closeMobile({ restoreFocus: true })}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
        </div>

        <div className="navbar-menu">
          <span className="nav-section-label">Scanners &amp; workspace</span>

          {NAV_ITEMS.map(({ to, label, Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => closeMobile()}
              className={({ isActive }) => `menu-item ${isActive ? 'active' : ''}`}
            >
              <Icon size={18} aria-hidden="true" />
              <span className="menu-text">{label}</span>
            </NavLink>
          ))}
        </div>

        <div className="navbar-footer">
          <div className={`system-status-pill status-${badge.tone}`} title="Reflects backend /health/deep check only">
            <Activity size={13} aria-hidden="true" />
            <span>{badge.label}</span>
          </div>

          {user && user.email && user.email.toLowerCase() === 'yashwardhans782@gmail.com' && (
            <RouterLink
              to="/admin"
              onClick={() => closeMobile()}
              className="menu-item admin-menu-item"
              style={{ color: 'var(--danger)' }}
            >
              <ShieldCheck size={18} aria-hidden="true" />
              <span className="menu-text">Admin Panel</span>
              <span className="admin-badge">ADMIN</span>
            </RouterLink>
          )}

          {guest ? (
            <div className="guest-footer-box">
              <div className="guest-session-label">
                <User size={14} aria-hidden="true" />
                <span>Guest session</span>
              </div>
              <button type="button" onClick={handleSignInClick} className="btn-signin-nav">
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in</span>
              </button>
            </div>
          ) : (
            user && (
              <RouterLink
                to="/profile"
                onClick={() => closeMobile()}
                className="user-profile-widget"
              >
                <div className="user-avatar">
                  <User size={14} aria-hidden="true" />
                </div>
                <div className="user-info">
                  <span className="user-name">{user.name}</span>
                  <span className="user-email">{user.email || 'Signed in'}</span>
                </div>
              </RouterLink>
            )
          )}

          <button type="button" onClick={handleLogoutClick} className="btn-logout">
            <LogOut size={14} aria-hidden="true" />
            <span>{guest ? 'Exit guest' : 'Sign out'}</span>
          </button>
        </div>
      </nav>
    </>
  );
}
