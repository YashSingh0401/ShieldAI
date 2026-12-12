import { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Search,
  Globe,
  FileImage,
  Film,
  Volume2,
  ShieldAlert,
  CheckCircle,
  AlertTriangle,
  HelpCircle,
  Filter,
  RefreshCw,
  ArrowLeft,
  ArrowRight,
  LogIn,
} from 'lucide-react';
import { api } from '../api/client.js';
import { isGuestUser } from '../utils/authSession';
import { classifyHistoryRecord } from '../utils/scanHistoryStatus';
import './ScanHistory.css';

const TYPE_ICONS = {
  url: Globe,
  image: FileImage,
  video: Film,
  audio: Volume2,
};

const TYPE_LABELS = {
  url: 'Link',
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
};

function StatusIcon({ badgeKey }) {
  if (badgeKey === 'safe') return <CheckCircle size={13} aria-hidden="true" />;
  if (badgeKey === 'warning' || badgeKey === 'unavailable') return <AlertTriangle size={13} aria-hidden="true" />;
  if (badgeKey === 'unknown') return <HelpCircle size={13} aria-hidden="true" />;
  return <ShieldAlert size={13} aria-hidden="true" />;
}

export default function ScanHistory({ user }) {
  const navigate = useNavigate();
  const guest = isGuestUser(user);

  const [logs, setLogs] = useState([]);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(!guest);
  const [authRequired, setAuthRequired] = useState(guest);
  const [error, setError] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const requestIdRef = useRef(0);

  // Debounce search query and reset page to 1 when query settles
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchHistory = useCallback(async () => {
    if (guest) {
      setAuthRequired(true);
      setLogs([]);
      setHasNext(false);
      setError(null);
      setLoading(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError(null);
    setAuthRequired(false);

    try {
      const params = {
        limit: pageSize + 1,
        offset: (page - 1) * pageSize,
      };
      if (filterType !== 'all') params.scan_type = filterType;
      if (debouncedQuery) params.q = debouncedQuery;

      const data = await api.get('/verify/history', params);
      if (reqId !== requestIdRef.current) return;

      const rows = Array.isArray(data) ? data : [];
      setHasNext(rows.length > pageSize);
      setLogs(rows.slice(0, pageSize));
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      console.error('Failed to fetch scan history:', err);
      if (err.isAuthError || err.status === 401) {
        setAuthRequired(true);
        setLogs([]);
        setHasNext(false);
      } else {
        setError(err.message || 'Could not load scan history.');
        setLogs([]);
        setHasNext(false);
      }
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [guest, filterType, debouncedQuery, page, pageSize]);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const handleFilterChange = (nextType) => {
    setFilterType(nextType);
    setPage(1);
  };

  const handlePageSizeChange = (nextSize) => {
    setPageSize(nextSize);
    setPage(1);
  };

  const handleClearFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setFilterType('all');
    setPage(1);
  };

  const formatTimestamp = (ts) => {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return ts;
    }
  };

  const hasActiveFilters = filterType !== 'all' || debouncedQuery.length > 0 || page > 1;

  return (
    <div className="scan-history-container">
      <header className="page-header">
        <h1 className="page-title">Scan history</h1>
        <p className="page-subtitle">
          Review previous link, image, video, and audio checks saved to your account.
        </p>
      </header>

      {!authRequired && (
        <div className="history-controls">
          <div className="search-wrapper">
            <Search size={16} className="search-icon" aria-hidden="true" />
            <input
              type="text"
              aria-label="Search scan history"
              className="form-input search-input"
              placeholder="Search by target, type, or status..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <div className="filter-group">
            <Filter size={16} className="filter-icon" aria-hidden="true" />
            <select
              aria-label="Filter by scan type"
              className="form-input filter-select"
              value={filterType}
              onChange={(e) => handleFilterChange(e.target.value)}
            >
              <option value="all">All types</option>
              <option value="url">Links</option>
              <option value="image">Images</option>
              <option value="video">Videos</option>
              <option value="audio">Audio</option>
            </select>
          </div>

          <button
            type="button"
            onClick={fetchHistory}
            className="btn btn-secondary btn-sm"
            disabled={loading}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>
      )}

      <div className="history-table-wrapper">
        {authRequired ? (
          <div className="history-empty">
            <LogIn size={40} className="empty-icon" aria-hidden="true" />
            <h2>Sign in to view saved history</h2>
            <p>
              Private scan history is linked to your Google account. In guest mode you can still run link checks without storing history.
            </p>
            <div className="history-empty-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => navigate('/login', { state: { from: '/history' } })}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in</span>
              </button>
              <Link to="/scan-link" className="btn btn-secondary btn-sm">
                Check a link
              </Link>
            </div>
          </div>
        ) : loading ? (
          <div className="history-loading" role="status" aria-live="polite">
            <div className="spinner" aria-hidden="true" />
            <span>Loading scan history…</span>
          </div>
        ) : error ? (
          <div className="history-empty" role="alert">
            <ShieldAlert size={40} className="empty-icon" aria-hidden="true" />
            <h2>Couldn&apos;t load scan history</h2>
            <p>{error}</p>
            <button type="button" onClick={fetchHistory} className="btn btn-primary btn-sm">
              Try again
            </button>
          </div>
        ) : logs.length === 0 ? (
          <div className="history-empty">
            <Search size={40} className="empty-icon" aria-hidden="true" />
            <h2>{hasActiveFilters ? 'No matching scans' : 'No scans yet'}</h2>
            <p>
              {hasActiveFilters
                ? 'No saved scans matched your current filter or page.'
                : 'Run your first check to start recording results here.'}
            </p>
            <div className="history-empty-actions">
              {hasActiveFilters ? (
                <>
                  {page > 1 && (
                    <button
                      type="button"
                      onClick={() => setPage(1)}
                      className="btn btn-secondary btn-sm"
                    >
                      Go to page 1
                    </button>
                  )}
                  {(filterType !== 'all' || debouncedQuery) && (
                    <button
                      type="button"
                      onClick={handleClearFilters}
                      className="btn btn-primary btn-sm"
                    >
                      Clear filters
                    </button>
                  )}
                </>
              ) : (
                <Link to="/scan-link" className="btn btn-primary btn-sm">
                  Start a scan
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="history-table-container">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Target</th>
                  <th>Date</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const TypeIcon = TYPE_ICONS[log.scan_type] || ShieldAlert;
                  const typeLabel = TYPE_LABELS[log.scan_type] || log.scan_type || 'Unknown';
                  const classified = classifyHistoryRecord(log);

                  return (
                    <tr key={log.id}>
                      <td className="td-type" data-label="Type">
                        <span className={`type-badge type-${log.scan_type || 'other'}`}>
                          <TypeIcon size={14} aria-hidden="true" />
                          <span>{typeLabel}</span>
                        </span>
                      </td>
                      <td className="td-target" data-label="Target">
                        <span className="target-text" title={log.target}>
                          {log.target}
                        </span>
                      </td>
                      <td className="td-timestamp" data-label="Date">
                        <span className="timestamp-text">{formatTimestamp(log.timestamp)}</span>
                      </td>
                      <td className="td-result" data-label="Result">
                        <div className="result-cell-group">
                          <span className={`status-tag status-${classified.key}`}>
                            <StatusIcon badgeKey={classified.key} />
                            <span>{classified.label}</span>
                          </span>
                          {classified.score !== null && (
                            <span className="risk-score-mono">{classified.score}%</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!authRequired && !loading && !error && (logs.length > 0 || page > 1) && (
          <div className="pagination-controls">
            <div className="pagination-buttons">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                <span>Previous</span>
              </button>
              <span className="pagination-page-label">Page {page}</span>
              <button
                type="button"
                onClick={() => setPage((p) => p + 1)}
                className="btn btn-secondary btn-sm"
                disabled={!hasNext}
              >
                <span>Next</span>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>

            <label className="page-size-label">
              <span>Per page</span>
              <select
                aria-label="Rows per page"
                className="form-input filter-select page-size-select"
                value={pageSize}
                onChange={(e) => handlePageSizeChange(parseInt(e.target.value, 10))}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
