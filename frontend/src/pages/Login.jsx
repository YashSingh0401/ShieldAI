import { useState, useEffect, useRef, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, ArrowRight, ShieldAlert, Zap } from 'lucide-react';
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
      console.error("Google authentication failed:", err);
      setAuthError(err.message || "Verification of Google accounts failed.");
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
      if (typeof google !== 'undefined') {
        try {
          const client_id = import.meta.env.VITE_GOOGLE_CLIENT_ID || "1028308412850-dummyclientid.apps.googleusercontent.com";
          
          google.accounts.id.initialize({
            client_id: client_id,
            callback: (resp) => credentialCallbackRef.current(resp)
          });

          const btnHost = document.getElementById("google-signin-btn-div");
          if (btnHost) {
            google.accounts.id.renderButton(
              btnHost,
              {
                theme: "filled_blue",
                size: "large",
                width: 340,
                text: "signin_with",
                shape: "rectangular"
              }
            );
          }
        } catch (err) {
          console.error("Google Identity Services render error:", err);
        }
      }
    };

    initGoogleOAuth();

    const pollTimer = setInterval(() => {
      if (typeof google !== 'undefined') {
        initGoogleOAuth();
        clearInterval(pollTimer);
      }
    }, 500);

    return () => clearInterval(pollTimer);
  }, []);

  return (
    <div className="login-page-container">
      <div className="login-card glass-card animate-fade-in">
        <div className="login-header">
          <div className="login-logo">
            <ShieldCheck size={36} className="logo-icon" />
            <h1 className="login-title">Shield<span className="brand-highlight">.AI</span></h1>
          </div>
          <p className="login-subtitle">
            Enterprise Digital Assets & Media Forensics Portal
          </p>
        </div>

        <div className="login-oauth-wrapper">
          <div id="google-signin-btn-div"></div>
        </div>

        {authError && (
          <div className="auth-error-banner">
            {authError}
          </div>
        )}

        <div className="divider-line">Or explore console</div>

        <button onClick={handleGuestLogin} className="btn btn-secondary guest-btn">
          <Lock size={15} />
          <span>Enter as Guest Inspector</span>
          <ArrowRight size={14} />
        </button>

        <div className="login-feature-list">
          <div className="login-feature-item">
            <ShieldAlert size={14} className="feature-icon" />
            <span>ELA Image & Video Splice Forensics</span>
          </div>
          <div className="login-feature-item">
            <Zap size={14} className="feature-icon" />
            <span>Shannon Entropy Phishing Protection</span>
          </div>
        </div>
      </div>

      {googleLoading && (
        <div className="google-oauth-overlay">
          <div className="oauth-popup glass-card">
            <div className="spinner"></div>
            <h4>{loadingTitle}</h4>
            <p>{loadingMessage}</p>
          </div>
        </div>
      )}
    </div>
  );
}
