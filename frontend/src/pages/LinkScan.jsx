import { useState } from 'react';
import { Shield, Globe, Search, RefreshCw, List, Download } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import CertificateModal from '../components/CertificateModal';
import ScanStatus from '../components/scanner/ScanStatus';
import ResultSummary from '../components/scanner/ResultSummary';
import { resolveScanOutcome } from '../utils/scanOutcome';
import '../components/scanner/ScannerLayout.css';
import './LinkScan.css';

export default function LinkScan({ onScan }) {
  const [urlInput, setUrlInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [lastSubmittedUrl, setLastSubmittedUrl] = useState('');
  const [result, setResult] = useState(null);
  const [showCert, setShowCert] = useState(false);

  const [batchMode, setBatchMode] = useState(false);
  const [batchResults, setBatchResults] = useState([]);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);

  const exportJSON = () => {
    if (!result) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `shieldAI_url_report_${result.domain || 'link'}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success('JSON report exported.');
  };

  const calculateRisk = async (rawUrl) => {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      setScanError('Enter a link to scan, such as https://example.com.');
      return;
    }

    setLastSubmittedUrl(trimmed);
    setLoading(true);
    setScanError(null);
    setResult(null);

    try {
      const data = await api.get('/verify/url', { url: trimmed });
      if (!data || typeof data !== 'object' || typeof data.risk_score !== 'number') {
        throw new Error('The link-checking service returned an unexpected response.');
      }
      setResult(data);

      const outcome = resolveScanOutcome('url', data);
      const msg = `${outcome.title}${outcome.score !== null ? ` (${outcome.score}/100)` : ''}`;
      if (outcome.key === 'clean') toast.success(msg);
      else if (outcome.key === 'high') toast.error(msg);
      else toast(msg);

      if (onScan) {
        onScan({
          target: data.url || trimmed,
          result: data.risk_level,
          risk: data.risk_score,
          status: data.levelClass === 'safe' ? 'success' : data.levelClass === 'suspicious' ? 'warning' : 'danger',
        });
      }
    } catch (err) {
      console.error('URL scan failed:', err);
      const msg = err.message || 'Could not reach the link-checking service.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleScan = (e) => {
    e.preventDefault();
    if (loading) return;
    calculateRisk(urlInput);
  };

  const handleBatchScan = async () => {
    const urls = urlInput
      .split('\n')
      .map((u) => u.trim())
      .filter((u) => u.length > 0)
      .slice(0, 10);
    if (urls.length === 0) {
      toast.error('Enter at least one URL (one per line).');
      return;
    }
    setBatchLoading(true);
    setBatchResults([]);
    setBatchProgress(0);
    const results = [];
    for (let i = 0; i < urls.length; i++) {
      try {
        const data = await api.get('/verify/url', { url: urls[i] });
        const out = resolveScanOutcome('url', data);
        results.push({ url: urls[i], ...data, outcome: out, error: null });
      } catch (err) {
        results.push({
          url: urls[i],
          risk_score: null,
          risk_level: 'Scan failed',
          levelClass: 'error',
          outcome: resolveScanOutcome('url', null, err.message || 'Scan failed'),
          error: err.message || 'Scan failed',
        });
      }
      setBatchProgress(Math.round(((i + 1) / urls.length) * 100));
    }
    setBatchResults(results);
    setBatchLoading(false);
    toast.success(`Batch scan complete: ${results.filter((r) => !r.error).length}/${urls.length} checked.`);
  };

  const exportBatchCSV = () => {
    if (!batchResults.length) return;
    const header = ['URL', 'Indicator Score', 'Outcome', 'Domain', 'Error'];
    const rows = batchResults.map((r) => [
      `"${r.url}"`,
      r.risk_score ?? '',
      `"${r.outcome?.title || r.risk_level || ''}"`,
      `"${r.domain ?? ''}"`,
      `"${r.error ?? ''}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = 'shieldAI_batch_url_scan.csv';
    a.click();
    toast.success('CSV exported.');
  };

  const loadSample = (sampleUrl) => {
    setUrlInput(sampleUrl);
    calculateRisk(sampleUrl);
  };

  const hasSinglePanelContent = Boolean(!batchMode && (loading || scanError || result));
  const outcome = result ? resolveScanOutcome('url', result) : null;
  const entropyNumeric = result ? Number.parseFloat(result.entropy) : 0;

  return (
    <div className="scanner-page link-scan-container">
      <header className="page-header">
        <h1 className="page-title">Check link</h1>
        <p className="page-subtitle">
          Inspect URLs for phishing patterns, domain randomness, lookalike hosts, and certificate age.
        </p>
      </header>

      <div className="batch-mode-toggle">
        <button
          id="btn-single-mode"
          type="button"
          className={`btn btn-sm ${!batchMode ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setBatchMode(false);
            setBatchResults([]);
          }}
        >
          <Search size={14} aria-hidden="true" />
          <span>Single link</span>
        </button>
        <button
          id="btn-batch-mode"
          type="button"
          className={`btn btn-sm ${batchMode ? 'btn-primary' : 'btn-secondary'}`}
          onClick={() => {
            setBatchMode(true);
            setResult(null);
            setScanError(null);
          }}
        >
          <List size={14} aria-hidden="true" />
          <span>Batch scan (up to 10)</span>
        </button>
      </div>

      <div className={`scanner-grid ${hasSinglePanelContent ? '' : 'single-column'}`}>
        {/* Input Column */}
        <div className="scanner-input-col">
          <div className="glass-card scan-panel">
            {batchMode ? (
              <div className="batch-input-area">
                <label htmlFor="batch-url-input" className="batch-label">
                  <List size={16} aria-hidden="true" />
                  <span>Paste up to 10 URLs, one per line</span>
                </label>
                <textarea
                  id="batch-url-input"
                  className="form-input batch-textarea"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder={"https://example.com\nhttp://account-check.example/login"}
                  rows={6}
                />
                <button
                  id="btn-run-batch"
                  type="button"
                  className="btn btn-primary"
                  onClick={handleBatchScan}
                  disabled={batchLoading}
                  style={{ minHeight: '44px' }}
                >
                  {batchLoading ? (
                    <RefreshCw size={16} className="btn-spinner" aria-hidden="true" />
                  ) : (
                    <List size={16} aria-hidden="true" />
                  )}
                  <span>{batchLoading ? `Checking… ${batchProgress}%` : 'Run batch scan'}</span>
                </button>

                {batchLoading && (
                  <div className="batch-progress-bar" role="status" aria-live="polite">
                    <div className="batch-progress-fill" style={{ width: `${batchProgress}%` }} />
                  </div>
                )}

                {batchResults.length > 0 && !batchLoading && (
                  <div className="batch-results">
                    <div className="batch-results-header">
                      <h2>{batchResults.length} URL(s) checked</h2>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={exportBatchCSV}>
                        <Download size={14} aria-hidden="true" />
                        <span>Export CSV</span>
                      </button>
                    </div>
                    <div className="batch-table-scroll">
                      <table className="batch-table">
                        <thead>
                          <tr>
                            <th>URL</th>
                            <th>Indicator</th>
                            <th>Outcome</th>
                            <th>Domain age</th>
                          </tr>
                        </thead>
                        <tbody>
                          {batchResults.map((r, i) => (
                            <tr key={i} className={`batch-row batch-row-${r.outcome?.key || 'error'}`}>
                              <td className="batch-url-cell" title={r.url}>
                                {r.url}
                              </td>
                              <td className="batch-score-cell">
                                {r.error || r.outcome?.score == null ? '—' : `${r.outcome.score}/100`}
                              </td>
                              <td>
                                <span className={`batch-badge batch-badge-${r.outcome?.key || 'error'}`}>
                                  {r.outcome?.title || 'Scan failed'}
                                </span>
                              </td>
                              <td>{r.whois_age_days != null ? `${r.whois_age_days}d` : '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <>
                <form onSubmit={handleScan} className="scan-form" noValidate>
                  <label htmlFor="link-scan-input" className="scan-field-label">
                    Website link or URL
                  </label>
                  <div className="search-wrapper">
                    <div className="link-input-box">
                      <Globe size={18} className="input-globe-icon" aria-hidden="true" />
                      <input
                        id="link-scan-input"
                        type="text"
                        inputMode="url"
                        value={urlInput}
                        onChange={(e) => setUrlInput(e.target.value)}
                        placeholder="https://example.com or paste a link to check"
                        className="form-input scan-input"
                      />
                    </div>
                    <button
                      type="submit"
                      className="btn btn-primary scan-submit"
                      disabled={loading}
                    >
                      {loading ? (
                        <RefreshCw size={16} className="btn-spinner" aria-hidden="true" />
                      ) : (
                        <Search size={16} aria-hidden="true" />
                      )}
                      <span>{loading ? 'Checking…' : 'Check link'}</span>
                    </button>
                  </div>
                </form>

                <div className="samples-panel">
                  <span className="samples-label">Try example inputs:</span>
                  <button
                    type="button"
                    onClick={() => loadSample('https://github.com/microsoft/vscode')}
                    className="btn btn-secondary btn-sm"
                  >
                    Clean repository URL
                  </button>
                  <button
                    type="button"
                    onClick={() => loadSample('http://paytm-kyc-verify-update.in/auth')}
                    className="btn btn-secondary btn-sm"
                  >
                    Lookalike sample
                  </button>
                  <button
                    type="button"
                    onClick={() => loadSample('https://auth-session-secure-382a.xyz/login')}
                    className="btn btn-secondary btn-sm"
                  >
                    High-entropy sample
                  </button>
                </div>

                {!loading && !result && !scanError && (
                  <div className="scan-instructions">
                    <Shield size={28} className="inst-icon" aria-hidden="true" />
                    <p>
                      Paste a link above to check protocol safety, domain randomness, brand impersonation cues, and certificate age.
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Unified Report Column: Outcome -> What the scan found -> Evidence -> Export */}
        {hasSinglePanelContent && (
          <div className="scanner-report-col">
            <ScanStatus
              loading={loading}
              loadingLabel="Checking link…"
              error={scanError}
              onRetry={() => calculateRisk(lastSubmittedUrl || urlInput)}
            />

            {result && !loading && outcome && (
              <>
                <ResultSummary
                  outcome={outcome}
                  target={result.url || result.domain}
                />

                {/* 3. Visual Evidence */}
                <section className="glass-card evidence-card" aria-labelledby="link-evidence-heading">
                  <h3 id="link-evidence-heading" className="section-card-title">
                    Evidence
                  </h3>

                  <div className="entropy-info-box">
                    <div className="entropy-header">
                      <span>Domain character randomness (Shannon entropy)</span>
                      <span className="entropy-value">{result.entropy ?? '—'}</span>
                    </div>
                    <div className="entropy-meter-track" aria-hidden="true">
                      <div
                        className="entropy-meter-fill"
                        style={{
                          width: `${Math.min((entropyNumeric / 5) * 100, 100)}%`,
                          backgroundColor: entropyNumeric > 3.8 ? 'var(--warning)' : 'var(--accent)',
                        }}
                      />
                    </div>
                    <span className="entropy-explainer">
                      Values above 3.8 often reflect generated or obfuscated domains.
                    </span>
                  </div>

                  {result.coverage?.is_partial && (
                    <div className="url-coverage-notice" role="note">
                      <strong>Partial threat-feed coverage:</strong> {result.coverage.summary}
                    </div>
                  )}

                  <div className="link-key-checks-grid">
                    <div className="key-check-tile">
                      <span className="tile-k">Domain</span>
                      <strong className="tile-v tile-mono">{result.domain || '—'}</strong>
                    </div>
                    <div className="key-check-tile">
                      <span className="tile-k">Semantic phish indicator</span>
                      <strong className="tile-v">
                        {result.semantic_phish ? `${result.semantic_phish.phish_score}/100` : '—'}
                      </strong>
                    </div>
                    <div className="key-check-tile">
                      <span className="tile-k">Certificate age</span>
                      <strong className="tile-v">
                        {result.threat_intel?.cert_age_days != null
                          ? `${result.threat_intel.cert_age_days} days`
                          : 'Unavailable'}
                      </strong>
                    </div>
                    <div className="key-check-tile">
                      <span className="tile-k">URLhaus status</span>
                      <strong className="tile-v">
                        {result.threat_intel?.urlhaus?.status === 'listed'
                          ? `${result.threat_intel.urlhaus.count ?? 0} hits`
                          : result.threat_intel?.urlhaus?.status === 'auth_required'
                          ? 'Auth key needed'
                          : result.threat_intel?.urlhaus?.status === 'skipped'
                          ? 'Offline test skip'
                          : result.threat_intel?.urlhaus?.status || 'Not checked'}
                      </strong>
                    </div>
                  </div>

                  <details className="tech-details-disclosure">
                    <summary>Technical details</summary>
                    <div className="tech-details-body">
                      {result.coverage?.is_partial && (
                    <div className="url-coverage-notice" role="note">
                      <strong>Partial threat-feed coverage:</strong> {result.coverage.summary}
                    </div>
                  )}

                  <div className="link-key-checks-grid">
                        <div className="key-check-tile">
                          <span className="tile-k">PhishTank</span>
                          <strong className="tile-v">{result.threat_intel?.phishtank || 'Unknown'}</strong>
                        </div>
                        <div className="key-check-tile">
                          <span className="tile-k">WHOIS domain age</span>
                          <strong className="tile-v">
                            {result.whois_age_days != null ? `${result.whois_age_days} days` : 'Unavailable'}
                          </strong>
                        </div>
                        <div className="key-check-tile">
                          <span className="tile-k">Resolved IP</span>
                          <strong className="tile-v tile-mono">
                            {result.live_meta?.ip_address || 'Unavailable'}
                          </strong>
                        </div>
                        <div className="key-check-tile">
                          <span className="tile-k">HTTP / Redirects</span>
                          <strong className="tile-v">
                            {result.live_meta?.http_status
                              ? `HTTP ${result.live_meta.http_status} (${result.live_meta.redirects ?? 0} redirects)`
                              : 'Unavailable'}
                          </strong>
                        </div>
                      </div>

                      {result.threat_intel?.intel_signals?.length > 0 && (
                        <div>
                          <h4 className="tech-subhead">Threat intelligence log</h4>
                          <ul className="findings-list">
                            {result.threat_intel.intel_signals.map((s, i) => (
                              <li key={i}>{s}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </details>
                </section>

                {/* 4. Export */}
                <section className="glass-card export-card" aria-labelledby="link-export-heading">
                  <h3 id="link-export-heading" className="section-card-title">
                    Export
                  </h3>
                  <div className="export-row">
                    <button type="button" onClick={exportJSON} className="btn btn-secondary btn-sm">
                      Export JSON
                    </button>
                    <button type="button" onClick={() => setShowCert(true)} className="btn btn-primary btn-sm">
                      Export PDF summary
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </div>

      {showCert && result && (
        <CertificateModal result={result} scanType="url" onClose={() => setShowCert(false)} />
      )}
    </div>
  );
}
