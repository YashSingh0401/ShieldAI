import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Globe,
  FileImage,
  ShieldAlert,
  Film,
  Volume2,
  Database,
  Server,
  Cpu,
  HelpCircle,
  ArrowRight,
  LogIn,
  RefreshCw,
} from 'lucide-react';
import StatCard from '../components/StatCard';
import { api } from '../api/client.js';
import { useApiHealth } from '../hooks/useApiHealth';
import { isGuestUser } from '../utils/authSession';
import { classifyHistoryRecord } from '../utils/scanHistoryStatus';
import './Dashboard.css';

const SCAN_SHORTCUTS = [
  { to: '/scan-link', label: 'Check link', desc: 'Inspect a URL for phishing signals', Icon: Globe },
  { to: '/verify-image', label: 'Check image', desc: 'Error level analysis & metadata', Icon: FileImage },
  { to: '/verify-video', label: 'Check video', desc: 'Frame timeline & compression checks', Icon: Film },
  { to: '/audio-verify', label: 'Check audio', desc: 'Prosody & synthetic speech checks', Icon: Volume2 },
];

function mapHealthItemStatus(health, checkKey) {
  if (health.state === 'checking') {
    return { label: 'Checking…', tone: 'neutral' };
  }
  if (health.state === 'unavailable') {
    return { label: 'Unavailable', tone: 'down' };
  }
  if (!health.checks) {
    return health.state === 'reachable' && checkKey === 'api'
      ? { label: 'Reachable', tone: 'ok' }
      : { label: 'Unknown', tone: 'neutral' };
  }
  if (checkKey === 'api') {
    return health.state === 'reachable'
      ? { label: 'Reachable', tone: 'ok' }
      : health.state === 'degraded'
      ? { label: 'Degraded', tone: 'warn' }
      : { label: 'Unknown', tone: 'neutral' };
  }
  const raw = health.checks[checkKey];
  if (typeof raw !== 'string') {
    return { label: 'Unknown', tone: 'neutral' };
  }
  const low = raw.toLowerCase();
  if (low === 'ok' || low === 'available') {
    return { label: 'Available', tone: 'ok' };
  }
  if (low.includes('missing') || low.includes('fallback')) {
    return { label: 'Fallback only', tone: 'warn' };
  }
  if (low.includes('disabled')) {
    return { label: 'Disabled', tone: 'neutral' };
  }
  if (low.includes('not installed')) {
    return { label: 'Not installed', tone: 'neutral' };
  }
  if (low.startsWith('error')) {
    return { label: 'Error', tone: 'down' };
  }
  return { label: 'Unknown', tone: 'neutral' };
}

export default function Dashboard({ user, historyVersion = 0, onOpenGuide }) {
  const navigate = useNavigate();
  const health = useApiHealth();
  const guest = isGuestUser(user);

  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(!guest);
  const [error, setError] = useState(null);
  const [authRequired, setAuthRequired] = useState(guest);

  const fetchDashboardHistory = useCallback(async () => {
    if (guest) {
      setAuthRequired(true);
      setLogs([]);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setAuthRequired(false);
    try {
      const data = await api.get('/verify/history', { limit: 100, offset: 0 });
      setLogs(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to fetch scan history:', err);
      if (err.isAuthError || err.status === 401) {
        setAuthRequired(true);
        setLogs([]);
      } else {
        setError(err.message || 'Could not load scan history.');
      }
    } finally {
      setLoading(false);
    }
  }, [guest]);

  useEffect(() => {
    fetchDashboardHistory();
  }, [fetchDashboardHistory, historyVersion]);

  const safeHistory = Array.isArray(logs) ? logs : [];
  const totalScans = safeHistory.length;

  const classifiedLogs = safeHistory.map((item) => ({
    item,
    classified: classifyHistoryRecord(item),
  }));

  const scansFlagged = classifiedLogs.filter((entry) => entry.classified.isFlagged).length;
  const mediaScans = safeHistory.filter(
    (item) => item.scan_type === 'image' || item.scan_type === 'video' || item.scan_type === 'audio'
  ).length;
  const urlScansCount = safeHistory.filter((item) => item.scan_type === 'url').length;
  const imgScansCount = safeHistory.filter((item) => item.scan_type === 'image').length;
  const videoScansCount = safeHistory.filter((item) => item.scan_type === 'video').length;
  const audioScansCount = safeHistory.filter((item) => item.scan_type === 'audio').length;

  const pct = (count) => (totalScans > 0 ? Math.round((count / totalScans) * 100) : 0);

  const categoryBreakdown = [
    { name: 'Link checks', count: urlScansCount, pct: pct(urlScansCount), color: 'var(--accent)' },
    { name: 'Image checks', count: imgScansCount, pct: pct(imgScansCount), color: '#a855f7' },
    { name: 'Video checks', count: videoScansCount, pct: pct(videoScansCount), color: '#f59e0b' },
    { name: 'Audio checks', count: audioScansCount, pct: pct(audioScansCount), color: '#10b981' },
    { name: 'Scans flagged', count: scansFlagged, pct: pct(scansFlagged), color: 'var(--danger)' },
  ];

  const formatTime = (ts) => {
    if (!ts) return 'Recent';
    try {
      return new Date(ts).toLocaleString(undefined, {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return 'Recent';
    }
  };

  const recentActivity = classifiedLogs.slice(0, 7).map(({ item, classified }) => ({
    id: item.id,
    type: item.scan_type,
    target: item.target,
    badgeLabel: classified.shortLabel,
    badgeKey: classified.key,
    score: classified.score,
    time: formatTime(item.timestamp),
  }));

  // Last 14 days trend (only shown when totalScans > 0)
  const trendData = (() => {
    const days = 14;
    const today = new Date();
    const buckets = {};
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      buckets[key] = { date: key, total: 0, riskSum: 0, flagged: 0 };
    }
    classifiedLogs.forEach(({ item, classified }) => {
      if (!item.timestamp) return;
      const key = new Date(item.timestamp).toISOString().slice(0, 10);
      if (buckets[key]) {
        buckets[key].total += 1;
        buckets[key].riskSum += typeof item.risk_score === 'number' ? item.risk_score : 0;
        if (classified.isFlagged) buckets[key].flagged += 1;
      }
    });
    return Object.values(buckets).map((b) => ({
      date: b.date,
      avgRisk: b.total > 0 ? Math.round(b.riskSum / b.total) : 0,
      total: b.total,
      flagged: b.flagged,
    }));
  })();

  const W = 100;
  const H = 30;
  const toX = (i) => (i / Math.max(1, trendData.length - 1)) * W;
  const toY = (v) => H - (v / 100) * H;
  const points = trendData.map((d, i) => `${toX(i).toFixed(1)},${toY(d.avgRisk).toFixed(1)}`).join(' ');
  const fillPoints = [
    `0,${H}`,
    ...trendData.map((d, i) => `${toX(i).toFixed(1)},${toY(d.avgRisk).toFixed(1)}`),
    `${W},${H}`,
  ].join(' ');

  const runtimeChecks = [
    { name: 'API server', desc: 'Backend HTTP health endpoint', Icon: Server, ...mapHealthItemStatus(health, 'api') },
    { name: 'Database', desc: 'Scan history storage connection', Icon: Database, ...mapHealthItemStatus(health, 'database') },
    { name: 'Video decoder (ffmpeg)', desc: 'Frame extraction runtime', Icon: Film, ...mapHealthItemStatus(health, 'ffmpeg') },
    { name: 'Vision-language AI check (CLIP)', desc: 'Semantic & synthetic image probe runtime', Icon: Cpu, ...mapHealthItemStatus(health, 'clip') },
  ];

  return (
    <div className="dashboard-container">
      <header className="page-header dashboard-page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            Start a new check, review recent scan history, and monitor API availability.
          </p>
        </div>
        {onOpenGuide && (
          <button type="button" onClick={onOpenGuide} className="btn btn-secondary btn-sm">
            <HelpCircle size={15} aria-hidden="true" />
            <span>How to use ShieldAI</span>
          </button>
        )}
      </header>

      {/* 1. Primary Action: New Scan */}
      <section className="glass-card new-scan-panel" aria-labelledby="new-scan-heading">
        <div className="new-scan-header">
          <div>
            <h2 id="new-scan-heading" className="panel-heading">New scan</h2>
            <p className="panel-sub">Choose what you want to check.</p>
          </div>
        </div>

        <div className="new-scan-shortcuts">
          {SCAN_SHORTCUTS.map(({ to, label, desc, Icon }) => (
            <Link key={to} to={to} className="scan-shortcut-card">
              <span className="shortcut-icon-wrap">
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="shortcut-text">
                <strong>{label}</strong>
                <span>{desc}</span>
              </span>
              <ArrowRight size={16} className="shortcut-arrow" aria-hidden="true" />
            </Link>
          ))}
        </div>
      </section>

      {/* 2. Summary Stats (only shown when signed in AND history exists) */}
      {!authRequired && !loading && !error && totalScans > 0 && (
        <section aria-label="Fetched scan summary" className="stats-section">
          <div className="stats-grid">
            <StatCard
              title="Total scans"
              value={totalScans}
              icon={Activity}
              colorClass="accent"
            />
            <StatCard
              title="Scans flagged"
              value={scansFlagged}
              icon={ShieldAlert}
              colorClass="danger"
            />
            <StatCard
              title="Media scans"
              value={mediaScans}
              icon={FileImage}
              colorClass="purple"
            />
          </div>
          <p className="stats-scope-note">
            Computed from the {totalScans} fetched history record{totalScans === 1 ? '' : 's'} (up to the latest 100).
          </p>
        </section>
      )}

      {/* 3. Recent Scans (above charts!) */}
      <section className="glass-card recent-scans-card" aria-labelledby="recent-scans-heading">
        <div className="card-header recent-card-header">
          <div>
            <h2 id="recent-scans-heading" className="panel-heading">Recent scans</h2>
            <span className="card-subtitle">
              {authRequired
                ? 'Account sign-in required for saved history'
                : 'Latest checks recorded for your account'}
            </span>
          </div>
          {!authRequired && totalScans > 0 && (
            <Link to="/history" className="btn btn-secondary btn-sm">
              View all
            </Link>
          )}
        </div>

        <div className="feed-body">
          {authRequired ? (
            <div className="empty-feed-state">
              <p>Saved scan history is private to signed-in accounts</p>
              <span>
                You are browsing in guest mode. Link checks work anytime; sign in with Google to upload media and save history.
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigate('/login', { state: { from: '/dashboard' } })}
                style={{ marginTop: '8px' }}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in to view history</span>
              </button>
            </div>
          ) : loading ? (
            <div className="empty-feed-state" role="status" aria-live="polite">
              <div className="skeleton skeleton-text wide" />
              <div className="skeleton skeleton-text" />
              <div className="skeleton skeleton-text short" />
            </div>
          ) : error ? (
            <div className="empty-feed-state" role="alert">
              <p>Couldn&apos;t load scan history</p>
              <span>{error}</span>
              <button
                type="button"
                onClick={fetchDashboardHistory}
                className="btn btn-secondary btn-sm"
                style={{ marginTop: '8px' }}
              >
                <RefreshCw size={14} aria-hidden="true" />
                <span>Try again</span>
              </button>
            </div>
          ) : recentActivity.length === 0 ? (
            <div className="empty-feed-state">
              <p>No scans recorded yet</p>
              <span>Pick a scanner above to run your first link, image, video, or audio check.</span>
            </div>
          ) : (
            <div className="activity-list">
              {recentActivity.map((act, idx) => (
                <div key={act.id || idx} className={`activity-item activity-tone-${act.badgeKey}`}>
                  <div className="activity-icon-col" aria-hidden="true">
                    {act.type === 'url' && <Globe size={15} />}
                    {act.type === 'image' && <FileImage size={15} />}
                    {act.type === 'video' && <Film size={15} />}
                    {act.type === 'audio' && <Volume2 size={15} />}
                  </div>
                  <div className="activity-info-col">
                    <span className="activity-target">{act.target}</span>
                    <span className="activity-meta-line">
                      <span className={`history-status-pill pill-${act.badgeKey}`}>
                        {act.badgeLabel}
                      </span>
                      {act.score !== null && (
                        <span className="activity-score">Indicator: {act.score}%</span>
                      )}
                    </span>
                  </div>
                  <span className="activity-time">{act.time}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 4. Optional Charts (only when history exists) */}
      {!authRequired && !loading && !error && totalScans > 0 && (
        <div className="dashboard-charts-grid">
          <section className="glass-card chart-card" aria-labelledby="breakdown-heading">
            <div className="card-header">
              <h2 id="breakdown-heading" className="panel-heading">Scan breakdown</h2>
              <span className="card-subtitle">
                Distribution across {totalScans} fetched record{totalScans === 1 ? '' : 's'}
              </span>
            </div>

            <div className="chart-body">
              <div className="bar-chart-container">
                {categoryBreakdown.map((item) => (
                  <div key={item.name} className="chart-bar-row">
                    <div className="bar-label-group">
                      <span className="bar-name">{item.name}</span>
                      <span className="bar-val">
                        {item.count} ({item.pct}%)
                      </span>
                    </div>
                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{
                          width: `${item.pct}%`,
                          background: item.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="glass-card trend-chart-card" aria-labelledby="trend-heading">
            <div className="card-header">
              <h2 id="trend-heading" className="panel-heading">
                Recent score trend <span className="trend-badge">Last 14 days</span>
              </h2>
              <span className="card-subtitle">Average indicator score per day (fetched records)</span>
            </div>

            <div className="trend-chart-wrap">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                preserveAspectRatio="none"
                className="trend-svg"
                aria-label="14-day average risk indicator sparkline"
              >
                <defs>
                  <linearGradient id="trendFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ef4444" stopOpacity="0.24" />
                    <stop offset="100%" stopColor="#ef4444" stopOpacity="0.02" />
                  </linearGradient>
                </defs>
                <line x1="0" y1={H} x2={W} y2={H} stroke="rgba(148,163,184,0.18)" strokeWidth="0.4" />
                <polygon points={fillPoints} fill="url(#trendFill)" />
                <polyline
                  points={points}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {trendData.map(
                  (d, i) =>
                    d.total > 0 && (
                      <circle
                        key={d.date}
                        cx={toX(i).toFixed(1)}
                        cy={toY(d.avgRisk).toFixed(1)}
                        r="1.3"
                        fill={d.flagged > 0 ? '#ef4444' : '#10b981'}
                      />
                    )
                )}
              </svg>
              <div className="trend-x-labels">
                <span>{trendData[0]?.date?.slice(5)}</span>
                <span>{trendData[6]?.date?.slice(5)}</span>
                <span>{trendData[13]?.date?.slice(5)}</span>
              </div>
              <div className="trend-legend">
                <span className="trend-leg trend-leg-threat">Flagged</span>
                <span className="trend-leg trend-leg-safe">Low risk</span>
                <span className="trend-total">{totalScans} fetched scans</span>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* 5. API & Runtime Check (only claims reachable/available from real /health/deep) */}
      <section className="glass-card sys-diagnostics-card" aria-labelledby="api-health-heading">
        <div className="card-header recent-card-header">
          <div>
            <h2 id="api-health-heading" className="panel-heading">API &amp; runtime status</h2>
            <span className="card-subtitle">
              Live check of /health/deep; checking API availability does not test every scan heuristic.
            </span>
          </div>
          <button
            type="button"
            onClick={health.refresh}
            className="btn btn-secondary btn-sm"
            aria-label="Refresh API status"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Check</span>
          </button>
        </div>

        <div className="diagnostics-grid">
          {runtimeChecks.map(({ name, desc, Icon, label, tone }) => (
            <div key={name} className="diagnostics-item">
              <div className="diag-icon-wrapper" aria-hidden="true">
                <Icon size={16} />
              </div>
              <div className="diag-info">
                <span className="diag-name">{name}</span>
                <span className="diag-desc">{desc}</span>
              </div>
              <div className={`diag-badge tone-${tone}`}>
                <span className="diag-dot" aria-hidden="true" />
                <span className="diag-status-text">{label}</span>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
