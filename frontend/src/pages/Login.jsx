import { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  ArrowLeft,
  ArrowRight,
  FileImage,
  History,
  Download,
} from 'lucide-react';
import { api, setToken, setStoredUser } from '../api/client.js';
import { createGuestUser, isGuestUser } from '../utils/authSession.js';
import './Login.css';

function getRedirectTarget(location) {
  const from = location.state?.from;
  if (
    typeof from === 'string' &&
    from.startsWith('/') &&
    !from.startsWith('//') &&
    from !== '/login' &&
    from !== '/admin-login'
  ) {
    return from;
  }
  const current = `${location.pathname || ''}${location.search || ''}`;
  if (current && current !== '/login' && current !== '/admin-login') {
    return current;
  }
  return '/dashboard';
}

export default function Login({ onLogin, user }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [googleLoading, setGoogleLoading] = useState(false);
  const [gsiReady, setGsiReady] = useState(false);
  const [loadingTitle, setLoadingTitle] = useState('Connecting Google Account');
  const [loadingMessage, setLoadingMessage] = useState('Verifying your account details securely...');
  const [authError, setAuthError] = useState('');

  const redirectTarget = getRedirectTarget(location);
  const isAuthenticatedUser = Boolean(user && !isGuestUser(user));

  useEffect(() => {
    if (isAuthenticatedUser) {
      navigate(redirectTarget, { replace: true });
    }
  }, [isAuthenticatedUser, navigate, redirectTarget]);

  const handleCredentialResponse = useCallback(async (response) => {
    setAuthError('');
    setLoadingTitle('Connecting Google Account');
    setLoadingMessage('Verifying your Google token securely...');
    setGoogleLoading(true);
    try {
      const data = await api.post('/auth/google', { credential: response.credential });
      setToken(data.token);
      setStoredUser(data.user);
      onLogin(data.user);
      setGoogleLoading(false);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      console.error('Google authentication failed:', err);
      setAuthError(err.message || 'Verification of Google account failed.');
      setGoogleLoading(false);
    }
  }, [navigate, onLogin, redirectTarget]);

  const credentialCallbackRef = useRef(handleCredentialResponse);
  useEffect(() => {
    credentialCallbackRef.current = handleCredentialResponse;
  }, [handleCredentialResponse]);

  const handleGuestLogin = () => {
    const guestUser = createGuestUser();
    setToken(null);
    localStorage.removeItem('shield_admin_token');
    localStorage.removeItem('shield_admin_user');
    setStoredUser(guestUser);
    onLogin(guestUser);
    navigate(redirectTarget, { replace: true });
  };

  useEffect(() => {
    const initGoogleOAuth = () => {
      /* global google */
      if (typeof google !== 'undefined' && google?.accounts?.id) {
        try {
          const client_id =
            import.meta.env.VITE_GOOGLE_CLIENT_ID ||
            '1028308412850-dummyclientid.apps.googleusercontent.com';

          google.accounts.id.initialize({
            client_id: client_id,
            callback: (resp) => credentialCallbackRef.current(resp),
          });

          const btnHost = document.getElementById('google-signin-btn-div');
          if (btnHost) {
            google.accounts.id.renderButton(btnHost, {
              theme: 'filled_blue',
              size: 'large',
              width: 340,
              text: 'signin_with',
              shape: 'rectangular',
            });
            setGsiReady(true);
          }
          return true;
        } catch (err) {
          console.error('Google Identity Services render error:', err);
        }
      }
      return false;
    };

    if (initGoogleOAuth()) return undefined;

    const pollTimer = setInterval(() => {
      if (initGoogleOAuth()) {
        clearInterval(pollTimer);
      }
    }, 500);

    return () => clearInterval(pollTimer);
  }, []);

  return (
    <div className="login-page-container">
      <div className="login-card glass-card">
        <div className="login-top-nav">
          <Link to="/" className="login-back-link">
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Back to home</span>
          </Link>
          {redirectTarget !== '/dashboard' && (
            <span className="login-redirect-badge">Continues to {redirectTarget}</span>
          )}
        </div>

        <div className="login-header">
          <div className="login-crest">
            <ShieldCheck size={28} className="logo-icon" aria-hidden="true" />
          </div>
          <h1 className="login-title">
            Sign in to Shield<span className="brand-highlight">.AI</span>
          </h1>
          <p className="login-subtitle">
            Sign in with Google to upload media files and save private scan history.
          </p>
        </div>

        <div className="login-oauth-panel">
          <div className="login-oauth-wrapper">
            <div id="google-signin-btn-div" />
            {!gsiReady && (
              <div className="oauth-loading-hint" role="status" aria-live="polite">
                Loading Google Sign-In button…
              </div>
            )}
          </div>
        </div>

        {authError && (
          <div className="auth-error-banner" role="alert">
            {authError}
          </div>
        )}

        <div className="divider-line">Or explore without signing in</div>

        <button type="button" onClick={handleGuestLogin} className="btn btn-secondary guest-btn">
          <Lock size={15} aria-hidden="true" />
          <span>Enter as Guest Inspector</span>
          <ArrowRight size={14} aria-hidden="true" />
        </button>

        <div className="login-feature-list" aria-label="Account benefits">
          <div className="login-feature-item">
            <FileImage size={15} className="feature-icon" aria-hidden="true" />
            <span>Upload images, video, and audio for server-side checks</span>
          </div>
          <div className="login-feature-item">
            <History size={15} className="feature-icon" aria-hidden="true" />
            <span>Keep private scan history across sessions</span>
          </div>
          <div className="login-feature-item">
            <Download size={15} className="feature-icon" aria-hidden="true" />
            <span>Export JSON, CSV, and printable PDF summaries</span>
          </div>
        </div>
      </div>

      {googleLoading && (
        <div className="google-oauth-overlay" role="status" aria-live="polite">
          <div className="oauth-popup glass-card">
            <div className="spinner" aria-hidden="true" />
            <h4>{loadingTitle}</h4>
            <p>{loadingMessage}</p>
          </div>
        </div>
      )}
    </div>
  );
}
