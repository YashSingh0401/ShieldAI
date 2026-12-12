import { lazy, Suspense, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Navbar from './components/Navbar';
import CyberBackground from './components/CyberBackground';
import OnboardingModal from './components/OnboardingModal';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import Login from './pages/Login';
import Landing from './pages/Landing';
import ErrorBoundary from './components/ErrorBoundary';
import { AdminRoute } from './components/AdminRoute.jsx';
import { getStoredUser, setStoredUser, setToken } from './api/client.js';
import { createGuestUser, isGuestUser } from './utils/authSession.js';
import './App.css';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const ImageVerify = lazy(() => import('./pages/ImageVerify'));
const LinkScan = lazy(() => import('./pages/LinkScan'));
const VideoVerify = lazy(() => import('./pages/VideoVerify'));
const AudioVerify = lazy(() => import('./pages/AudioVerify'));
const ScanHistory = lazy(() => import('./pages/ScanHistory'));
const Profile = lazy(() => import('./pages/Profile'));
const Privacy = lazy(() => import('./pages/Privacy'));
const Terms = lazy(() => import('./pages/Terms'));
const Admin = lazy(() => import('./pages/Admin.jsx'));
const AdminLogin = lazy(() => import('./pages/AdminLogin.jsx'));

function PageLoader() {
  return (
    <div className="page-loading-fallback" role="status" aria-live="polite">
      <div className="spinner" aria-hidden="true" />
      <span>Loading view…</span>
    </div>
  );
}

/** Wraps workspace routes with keyboard shortcuts */
function AnimatedRoutes({ user, addHistoryItem, historyVersion, onOpenGuide }) {
  const location = useLocation();
  useKeyboardShortcuts();

  return (
    <div className="page-enter" key={location.pathname}>
      <Suspense fallback={<PageLoader />}>
        <Routes location={location}>
          <Route
            path="/dashboard"
            element={
              <Dashboard
                user={user}
                historyVersion={historyVersion}
                onOpenGuide={onOpenGuide}
              />
            }
          />
          <Route
            path="/verify-image"
            element={<ImageVerify user={user} onVerify={(info) => addHistoryItem({ type: 'image', ...info })} />}
          />
          <Route
            path="/verify-video"
            element={<VideoVerify user={user} onVerify={(info) => addHistoryItem({ type: 'video', ...info })} />}
          />
          <Route
            path="/scan-link"
            element={<LinkScan user={user} onScan={(info) => addHistoryItem({ type: 'url', ...info })} />}
          />
          <Route
            path="/audio-verify"
            element={<AudioVerify user={user} onVerify={(info) => addHistoryItem({ type: 'audio', ...info })} />}
          />
          <Route path="/history" element={<ScanHistory user={user} />} />
          <Route path="/profile" element={<Profile user={user} />} />
          <Route
            path="*"
            element={
              <Dashboard
                user={user}
                historyVersion={historyVersion}
                onOpenGuide={onOpenGuide}
              />
            }
          />
        </Routes>
      </Suspense>
    </div>
  );
}

function AppShell() {
  const navigate = useNavigate();
  const [user, setUser] = useState(() => getStoredUser());
  const [historyVersion, setHistoryVersion] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);

  const isAuthenticated = !!user;

  const handleLogin = (userInfo) => {
    setUser(userInfo);
  };

  const handleEnterGuest = (targetPath = '/dashboard') => {
    if (user && !isGuestUser(user)) {
      navigate(targetPath);
      return;
    }
    const guestUser = createGuestUser();
    setToken(null);
    localStorage.removeItem('shield_admin_token');
    localStorage.removeItem('shield_admin_user');
    setStoredUser(guestUser);
    setUser(guestUser);
    navigate(targetPath);
  };

  const handleLogout = () => {
    setUser(null);
    setToken(null);
    setStoredUser(null);
    localStorage.removeItem('shield_admin_token');
    localStorage.removeItem('shield_admin_user');
  };

  const addHistoryItem = () => {
    setHistoryVersion((v) => v + 1);
  };

  return (
    <>
      <CyberBackground />
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: 'var(--bg-card)',
            color: 'var(--text-primary)',
            border: '1px solid var(--border)',
            borderRadius: 'var(--radius-sm)',
            boxShadow: 'var(--shadow-lg)',
            fontSize: '0.85rem',
            fontWeight: '500',
            padding: '12px 16px',
            zIndex: 99999,
          },
          success: {
            iconTheme: {
              primary: 'var(--success)',
              secondary: '#ffffff',
            },
          },
          error: {
            iconTheme: {
              primary: 'var(--danger)',
              secondary: '#ffffff',
            },
          },
        }}
      />
      <Routes>
        {/* Public Root Route */}
        <Route
          path="/"
          element={
            <Landing
              user={user}
              isGuest={isGuestUser(user)}
              onEnterGuest={handleEnterGuest}
            />
          }
        />

        {/* Public Login Route */}
        <Route path="/login" element={<Login onLogin={handleLogin} user={user} />} />

        {/* Admin Login Route */}
        <Route
          path="/admin-login"
          element={
            <Suspense fallback={<PageLoader />}>
              <AdminLogin />
            </Suspense>
          }
        />

        {/* Admin Portal Routes - Guarded by AdminRoute */}
        <Route
          path="/admin"
          element={
            <AdminRoute>
              <div className="app-container">
                <Navbar onLogout={handleLogout} user={user} />
                <main className="main-content">
                  <Suspense fallback={<PageLoader />}>
                    <Admin />
                  </Suspense>
                </main>
              </div>
            </AdminRoute>
          }
        />
        <Route
          path="/admin/users/:email"
          element={
            <AdminRoute>
              <div className="app-container">
                <Navbar onLogout={handleLogout} user={user} />
                <main className="main-content">
                  <Suspense fallback={<PageLoader />}>
                    <Admin />
                  </Suspense>
                </main>
              </div>
            </AdminRoute>
          }
        />

        {/* Public Legal Routes */}
        <Route
          path="/privacy"
          element={
            <Suspense fallback={<PageLoader />}>
              <Privacy />
            </Suspense>
          }
        />
        <Route
          path="/terms"
          element={
            <Suspense fallback={<PageLoader />}>
              <Terms />
            </Suspense>
          }
        />

        {/* Console Workspace Routes */}
        <Route
          path="/*"
          element={
            !isAuthenticated ? (
              <Login onLogin={handleLogin} user={user} />
            ) : (
              <div className="app-container">
                <Navbar onLogout={handleLogout} user={user} />
                <main className="main-content">
                  <AnimatedRoutes
                    user={user}
                    addHistoryItem={addHistoryItem}
                    historyVersion={historyVersion}
                    onOpenGuide={() => setGuideOpen(true)}
                  />
                </main>
                <OnboardingModal isOpen={guideOpen} onClose={() => setGuideOpen(false)} />
              </div>
            )
          }
        />
      </Routes>
    </>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <AppShell />
      </Router>
    </ErrorBoundary>
  );
}

export default App;
