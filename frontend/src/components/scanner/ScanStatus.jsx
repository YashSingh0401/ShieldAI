import { AlertTriangle, RefreshCw } from 'lucide-react';

/**
 * Shared scanner progress and inline error/retry banner.
 * Uses real backend progress when provided; falls back to an honest indeterminate status.
 */
export default function ScanStatus({
  loading = false,
  loadingLabel = 'Analyzing…',
  progress = null, // { progress: number, stage?: string } | null
  error = null,
  onRetry = null,
}) {
  if (loading) {
    const pct =
      progress && typeof progress.progress === 'number'
        ? Math.min(100, Math.max(0, Math.round(progress.progress)))
        : null;

    return (
      <div className="glass-card scanner-status-card" role="status" aria-live="polite">
        <div className="scanner-status-top">
          <div className="spinner" aria-hidden="true" />
          <div className="scanner-status-copy">
            <strong>{progress?.stage || loadingLabel}</strong>
            <span>
              {pct !== null
                ? `Progress: ${pct}%`
                : 'Waiting for analysis response…'}
            </span>
          </div>
        </div>
        <div className="scanner-progress-track" aria-hidden="true">
          {pct !== null ? (
            <div className="scanner-progress-fill" style={{ width: `${pct}%` }} />
          ) : (
            <div className="scanner-progress-indeterminate" />
          )}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-card scanner-error-card" role="alert" aria-live="assertive">
        <div className="scanner-error-header">
          <AlertTriangle size={20} className="scanner-error-icon" aria-hidden="true" />
          <div>
            <h2>Scan failed</h2>
            <p className="scanner-error-note">This is a request error, not a forensic verdict.</p>
          </div>
        </div>
        <p className="scanner-error-detail">{error}</p>
        {onRetry && (
          <button type="button" onClick={onRetry} className="btn btn-secondary btn-sm">
            <RefreshCw size={14} aria-hidden="true" />
            <span>Try again</span>
          </button>
        )}
      </div>
    );
  }

  return null;
}
