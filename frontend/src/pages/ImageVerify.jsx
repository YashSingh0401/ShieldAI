import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Upload, Sliders, Globe, Columns, Layers, LogIn, Info, Crosshair } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { isGuestUser } from '../utils/authSession';
import { SAMPLE_IMAGE_REPORT } from '../assets/sampleImageReport.js';
import CertificateModal from '../components/CertificateModal';
import ScanStatus from '../components/scanner/ScanStatus';
import ResultSummary from '../components/scanner/ResultSummary';
import { resolveScanOutcome } from '../utils/scanOutcome';
import '../components/scanner/ScannerLayout.css';
import './ImageVerify.css';

export default function ImageVerify({ user, onVerify }) {
  const navigate = useNavigate();
  const guest = isGuestUser(user);

  const [activeTab, setActiveTab] = useState('upload');
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const [loading, setLoading] = useState(false);
  const [wsProgress, setWsProgress] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [lastAction, setLastAction] = useState(null);
  const [result, setResult] = useState(null);

  const [opacity, setOpacity] = useState(50);
  const [compareMode, setCompareMode] = useState('overlay'); // 'overlay' | 'split'
  const [splitSlider, setSplitSlider] = useState(50);
  const [showHotspots, setShowHotspots] = useState(true);
  const [batchQueue, setBatchQueue] = useState([]);
  const [showCert, setShowCert] = useState(false);

  const fileInputRef = useRef(null);

  const displayData = result || SAMPLE_IMAGE_REPORT;
  const isSample = Boolean(!result && !loading && !scanError);
  const outcome = !loading && !scanError ? resolveScanOutcome('image', displayData) : null;
  const hotspots = Array.isArray(displayData.ela_hotspots) ? displayData.ela_hotspots : [];

  const exportJSON = () => {
    if (!result) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute(
      'download',
      `shieldAI_image_report_${(result.filename || 'image').replace(/\.[^/.]+$/, '')}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success('JSON report exported.');
  };

  const exportPDF = async () => {
    if (!result) return;
    if (result.scan_id) {
      const toastId = toast.loading('Generating forensic PDF certificate…');
      try {
        const token = localStorage.getItem('shield_session_token');
        const API_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000';
        const res = await fetch(`${API_BASE}/verify/report/${result.scan_id}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error('Failed to generate PDF');
        const blob = await res.blob();
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `shieldAI_forensic_report_${result.scan_id}.pdf`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
        toast.success('Forensic PDF report downloaded.', { id: toastId });
        return;
      } catch {
        toast.dismiss(toastId);
      }
    }
    setShowCert(true);
  };

  const verifyImageUrl = async (url) => {
    const trimmed = String(url || '').trim();
    if (!trimmed) {
      setScanError('Enter a direct image URL to check.');
      return;
    }

    setLastAction(() => () => verifyImageUrl(trimmed));
    setLoading(true);
    setWsProgress(null);
    setScanError(null);
    setResult(null);

    try {
      const data = await api.post('/verify/image-url', { url: trimmed });
      setResult(data);
      const out = resolveScanOutcome('image', data);
      if (out.key === 'clean') toast.success(out.title);
      else if (out.key === 'high') toast.error(out.title);
      else toast(out.title);

      if (onVerify) {
        onVerify({
          target: data.filename || trimmed,
          result: data.risk_level,
          risk: data.risk_score,
          status: data.is_clean ? 'success' : 'danger',
        });
      }
    } catch (err) {
      console.error('Image URL verification failed:', err);
      const msg =
        err.isAuthError || err.status === 401
          ? 'Sign in with Google to analyze remote images.'
          : err.message || 'Could not analyze image from URL.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const verifyImage = async (file) => {
    if (!file) return;

    setLastAction(() => () => verifyImage(file));
    setLoading(true);
    setWsProgress(null);
    setScanError(null);
    setResult(null);

    let ws = null;
    try {
      const wsUrl = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/^http/, 'ws');
      ws = new WebSocket(`${wsUrl}/ws/scan-progress`);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'image', filename: file.name }));
      };
      ws.onmessage = (event) => {
        try {
          const telemetry = JSON.parse(event.data);
          if (telemetry && typeof telemetry.progress === 'number') {
            setWsProgress(telemetry);
          }
        } catch {
          // ignore malformed progress events
        }
      };
    } catch {
      // Fallback to indeterminate progress status
    }

    try {
      const data = await api.upload('/verify/image', file);
      if (ws) ws.close();
      setResult(data);
      const out = resolveScanOutcome('image', data);
      if (out.key === 'clean') toast.success(out.title);
      else if (out.key === 'high') toast.error(out.title);
      else toast(out.title);

      if (onVerify) {
        onVerify({
          target: data.filename,
          result: data.risk_level,
          risk: data.risk_score,
          status: data.is_clean ? 'success' : 'danger',
        });
      }
    } catch (err) {
      if (ws) ws.close();
      console.error('Image verification failed:', err);
      const msg =
        err.isAuthError || err.status === 401
          ? 'Sign in with Google to upload and scan image files.'
          : err.message || 'Could not connect to the scan service.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setWsProgress(null);
    }
  };

  const processBatchFiles = async (fileList) => {
    if (!fileList || fileList.length === 0) return;

    if (fileList.length === 1) {
      verifyImage(fileList[0]);
      return;
    }

    const initialQueue = Array.from(fileList).map((f, i) => ({
      id: `${f.name}-${i}-${Date.now()}`,
      file: f,
      name: f.name,
      status: i === 0 ? 'scanning' : 'queued',
      result: null,
    }));
    setBatchQueue(initialQueue);
    toast(`Queued ${fileList.length} files for batch check`);

    for (let i = 0; i < initialQueue.length; i++) {
      const item = initialQueue[i];
      setBatchQueue((prev) => prev.map((q, idx) => (idx === i ? { ...q, status: 'scanning' } : q)));

      try {
        const data = await api.upload('/verify/image', item.file);
        const out = resolveScanOutcome('image', data);
        setBatchQueue((prev) =>
          prev.map((q, idx) => (idx === i ? { ...q, status: out.key, result: data } : q))
        );

        if (i === 0) {
          setResult(data);
          setScanError(null);
        }

        if (onVerify) {
          onVerify({
            target: data.filename,
            result: data.risk_level,
            risk: data.risk_score,
            status: data.is_clean ? 'success' : 'danger',
          });
        }
      } catch {
        setBatchQueue((prev) => prev.map((q, idx) => (idx === i ? { ...q, status: 'error' } : q)));
      }
    }
    toast.success('Batch check finished.');
  };

  const handleDrag = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === 'dragenter' || e.type === 'dragover') {
      setDragActive(true);
    } else if (e.type === 'dragleave') {
      setDragActive(false);
    }
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processBatchFiles(e.dataTransfer.files);
    }
  };

  const activeSliderVal = compareMode === 'overlay' ? opacity : splitSlider;

  const extraChips = [];
  if (typeof displayData.ai_probability === 'number') {
    extraChips.push(
      displayData.is_ai_generated || displayData.ai_probability >= 55
        ? `AI / synthetic likelihood: ${displayData.ai_probability}/100 (Flagged)`
        : `AI / synthetic likelihood: ${displayData.ai_probability}/100`
    );
  }
  if (displayData.c2pa?.verdict && displayData.c2pa.verdict !== 'UNSIGNED_MEDIA') {
    extraChips.push(`Content credentials: ${displayData.c2pa.verdict}`);
  }
  if (displayData.prnu?.sensor_verdict) {
    extraChips.push(`Sensor noise: ${displayData.prnu.sensor_verdict}`);
  }

  return (
    <div className="scanner-page image-verify-container">
      <header className="page-header">
        <h1 className="page-title">Check image</h1>
        <p className="page-subtitle">
          Compare JPEG compression error levels (ELA), metadata headers, and sensor patterns. Accepts JPEG, PNG, and WebP up to 50 MB.
        </p>
      </header>

      <div className="scanner-grid">
        {/* Input Column */}
        <div className="scanner-input-col">
          {guest && (
            <div className="guest-upload-notice" role="note">
              <p>
                <strong>Guest mode:</strong> You can try the local sample comparison on this page. Signing in with Google is required to upload or fetch your own images.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => navigate('/login', { state: { from: '/verify-image' } })}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in</span>
              </button>
            </div>
          )}

          <div className="tab-switch-group">
            <button
              type="button"
              className={`btn btn-sm ${activeTab === 'upload' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveTab('upload')}
            >
              <Upload size={14} aria-hidden="true" />
              <span>Upload file</span>
            </button>
            <button
              type="button"
              className={`btn btn-sm ${activeTab === 'url' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setActiveTab('url')}
            >
              <Globe size={14} aria-hidden="true" />
              <span>Check from URL</span>
            </button>
          </div>

          {activeTab === 'upload' ? (
            <div
              className={`glass-card drop-zone ${dragActive ? 'active' : ''}`}
              onDragEnter={handleDrag}
              onDragOver={handleDrag}
              onDragLeave={handleDrag}
              onDrop={handleDrop}
            >
              <div className="drop-zone-content">
                <Upload size={36} className="upload-icon" aria-hidden="true" />
                <h2>Drop an image here</h2>
                <p>JPEG, PNG, or WebP · up to 50 MB · batch upload supported</p>

                <div className="file-input-wrapper">
                  <label className="btn btn-primary" htmlFor="file-upload">
                    Select image
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    id="file-upload"
                    accept="image/*"
                    multiple
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        processBatchFiles(e.target.files);
                      }
                    }}
                    style={{ display: 'none' }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="glass-card url-upload-card">
              <div className="url-card-heading">
                <Globe size={18} className="url-card-icon" aria-hidden="true" />
                <h2>Check image from URL</h2>
              </div>
              <p className="url-card-desc">
                Paste a direct public image URL (JPEG, PNG, WebP) to inspect it without downloading manually.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!loading) verifyImageUrl(imageUrlInput);
                }}
                className="image-url-form"
                noValidate
              >
                <label htmlFor="image-url-input" className="sr-only">
                  Image URL
                </label>
                <input
                  id="image-url-input"
                  type="url"
                  className="form-input"
                  placeholder="https://example.com/photo.jpg"
                  value={imageUrlInput}
                  onChange={(e) => setImageUrlInput(e.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={loading}
                  style={{ minHeight: '44px' }}
                >
                  {loading ? 'Checking…' : 'Check remote image'}
                </button>
              </form>
            </div>
          )}

          {batchQueue.length > 0 && (
            <div className="glass-card batch-queue-card">
              <div className="batch-queue-header">
                <span>
                  Batch queue ({batchQueue.filter((q) => q.result).length}/{batchQueue.length})
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setBatchQueue([])}
                >
                  Clear
                </button>
              </div>

              <div className="batch-queue-list">
                {batchQueue.map((item, idx) => (
                  <button
                    key={item.id || idx}
                    type="button"
                    className="batch-queue-item"
                    disabled={!item.result}
                    onClick={() => item.result && setResult(item.result)}
                  >
                    <span className="batch-item-name">{item.name}</span>
                    <span className={`batch-item-status status-${item.status}`}>
                      {item.status === 'queued' && 'Queued'}
                      {item.status === 'scanning' && 'Checking…'}
                      {item.status === 'clean' && `Low risk (${item.result?.risk_score}/100)`}
                      {item.status === 'warning' && `Potential (${item.result?.risk_score}/100)`}
                      {item.status === 'high' && `Flagged (${item.result?.risk_score}/100)`}
                      {item.status === 'error' && 'Failed'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Report Column: Progress/Error or Outcome -> Findings -> Evidence -> Export */}
        <div className="scanner-report-col">
          <ScanStatus
            loading={loading}
            loadingLabel="Analyzing image compression & headers…"
            progress={wsProgress}
            error={scanError}
            onRetry={lastAction}
          />

          {!loading && !scanError && outcome && (
            <>
              <ResultSummary
                outcome={outcome}
                target={displayData.filename || displayData.source_url}
                isSample={isSample}
                sampleLabel="Local demo · Sample image report (no upload made)"
                extraBadges={
                  extraChips.length > 0 && (
                    <>
                      {extraChips.map((chip) => (
                        <span key={chip} className="outcome-chip">
                          {chip}
                        </span>
                      ))}
                    </>
                  )
                }
              />

              {/* 3. Visual Evidence: Prominent Before/After Compression Overlay */}
              <section className="glass-card evidence-card viewer-card" aria-labelledby="image-evidence-heading">
                <div className="viewer-header">
                  <div>
                    <h3 id="image-evidence-heading" className="section-card-title">
                      Before / after compression comparison
                    </h3>
                    <span className="viewer-sub">
                      Bright areas highlight regions that re-compress differently from their surroundings.
                    </span>
                  </div>

                  <div className="compare-controls-bar">
                    <div className="compare-mode-group" role="group" aria-label="Comparison view mode">
                      <button
                        type="button"
                        aria-pressed={compareMode === 'overlay'}
                        className={`btn btn-sm ${compareMode === 'overlay' ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setCompareMode('overlay')}
                      >
                        <Layers size={14} aria-hidden="true" />
                        <span>Overlay</span>
                      </button>
                      <button
                        type="button"
                        aria-pressed={compareMode === 'split'}
                        className={`btn btn-sm ${compareMode === 'split' ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setCompareMode('split')}
                      >
                        <Columns size={14} aria-hidden="true" />
                        <span>Split diff</span>
                      </button>
                    </div>

                    {hotspots.length > 0 && (
                      <button
                        type="button"
                        aria-pressed={showHotspots}
                        className={`btn btn-sm ${showHotspots ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => setShowHotspots((v) => !v)}
                      >
                        <Crosshair size={14} aria-hidden="true" />
                        <span>{showHotspots ? `Hide regions (${hotspots.length})` : `Show regions (${hotspots.length})`}</span>
                      </button>
                    )}

                    <div className="opacity-slider-group">
                      <Sliders size={15} className="slider-icon" aria-hidden="true" />
                      <label htmlFor="ela-compare-range" className="slider-label">
                        {compareMode === 'overlay'
                          ? `ELA overlay: ${opacity}%`
                          : `Split position: ${splitSlider}%`}
                      </label>
                      <input
                        id="ela-compare-range"
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={activeSliderVal}
                        aria-valuetext={`${activeSliderVal}%`}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (compareMode === 'overlay') setOpacity(val);
                          else setSplitSlider(val);
                        }}
                        className="opacity-range"
                      />
                    </div>
                  </div>
                </div>

                <div className="viewer-display">
                  <div className={`image-stack ${compareMode === 'split' ? 'split-diff-stack' : ''}`}>
                    <div className="image-stage">
                      <img
                        src={displayData.original}
                        alt={
                          compareMode === 'overlay'
                            ? 'Original uploaded or sample image'
                            : 'Original image (right side)'
                        }
                        className="viewer-base-image"
                      />
                      <img
                        src={displayData.ela}
                        alt={
                          compareMode === 'overlay'
                            ? 'Error Level Analysis compression map'
                            : 'Error Level Analysis view (left side)'
                        }
                        className="viewer-ela-overlay-img"
                        style={
                          compareMode === 'overlay'
                            ? { opacity: opacity / 100 }
                            : { clipPath: `inset(0 ${100 - splitSlider}% 0 0)` }
                        }
                      />
                      {compareMode === 'split' && (
                        <div
                          className="split-divider-line"
                          style={{ left: `${splitSlider}%` }}
                          aria-hidden="true"
                        />
                      )}
                      {showHotspots && hotspots.length > 0 && (
                        <div className="hotspot-overlay" aria-label={`${hotspots.length} flagged image regions`}>
                          {hotspots.map((hs, idx) => (
                            <div
                              key={`${hs.x}-${hs.y}-${idx}`}
                              className={`hotspot-box ${hs.kind === 'noise_mismatch' ? 'hotspot-noise' : 'hotspot-ela'}`}
                              style={{
                                left: `${hs.x * 100}%`,
                                top: `${hs.y * 100}%`,
                                width: `${hs.w * 100}%`,
                                height: `${hs.h * 100}%`,
                              }}
                              title={`${hs.kind === 'noise_mismatch' ? 'Noise mismatch' : 'ELA spike'} (${hs.ratio}×)`}
                            >
                              <span className="hotspot-tag">
                                #{idx + 1}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="display-legend">
                    {compareMode === 'overlay' ? (
                      <>
                        <span>0% = Original image</span>
                        <span>100% = Compression difference (ELA)</span>
                      </>
                    ) : (
                      <>
                        <span>Left: ELA map ({splitSlider}%)</span>
                        <span>Right: Original ({100 - splitSlider}%)</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Technical details disclosure */}
                <details className="tech-details-disclosure">
                  <summary>Technical details</summary>
                  <div className="tech-details-body">
                    {displayData.metadata && (
                      <div>
                        <h4 className="tech-subhead">EXIF &amp; header metadata</h4>
                        <div className="metadata-grid">
                          {Object.entries(displayData.metadata).map(([key, val]) => (
                            <div key={key} className="meta-row">
                              <span className="meta-key">{key}</span>
                              <span className="meta-value">{String(val)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {hotspots.length > 0 && (
                      <div>
                        <h4 className="tech-subhead">Localized splice / anomaly regions</h4>
                        <div className="metadata-grid">
                          {hotspots.map((hs, idx) => (
                            <div key={`${hs.x}-${hs.y}-${idx}`} className="meta-row">
                              <span className="meta-key">
                                Region #{idx + 1} · {hs.kind === 'noise_mismatch' ? 'Noise mismatch' : 'ELA spike'}
                              </span>
                              <span className="meta-value">
                                {hs.ratio}× baseline · ({Math.round(hs.x * 100)}%, {Math.round(hs.y * 100)}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {displayData.prnu && (
                      <div>
                        <h4 className="tech-subhead">PRNU camera sensor metrics</h4>
                        <div className="metadata-grid">
                          <div className="meta-row">
                            <span className="meta-key">PRNU indicator</span>
                            <span className="meta-value">{displayData.prnu.prnu_risk}/100</span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">Noise std (σ)</span>
                            <span className="meta-value">{displayData.prnu.noise_std ?? '—'}</span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">Bayer CFA index</span>
                            <span className="meta-value">{displayData.prnu.bayer_cfa_periodicity ?? '—'}</span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">Corr energy (PCE)</span>
                            <span className="meta-value">{displayData.prnu.pce ?? '—'}</span>
                          </div>
                        </div>
                        {displayData.prnu.sensor_noise_preview && (
                          <div className="sensor-preview-row">
                            <img
                              src={displayData.prnu.sensor_noise_preview}
                              alt="Extracted sensor noise residual"
                              className="sensor-preview-thumb"
                            />
                            <span>High-frequency residual extraction (amplified 7×)</span>
                          </div>
                        )}
                      </div>
                    )}

                    {(displayData.c2pa || displayData.watermark?.c2pa) && (() => {
                      const c2pa = displayData.c2pa || displayData.watermark.c2pa;
                      return (
                        <div>
                          <h4 className="tech-subhead">C2PA provenance &amp; credentials</h4>
                          <div className="metadata-grid">
                            <div className="meta-row">
                              <span className="meta-key">Verdict</span>
                              <span className="meta-value">{c2pa.verdict || 'UNSIGNED_MEDIA'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Manifest store</span>
                              <span className="meta-value">{c2pa.has_c2pa ? 'Present' : 'None'}</span>
                            </div>
                            {c2pa.claim_generator && (
                              <div className="meta-row">
                                <span className="meta-key">Claim tool</span>
                                <span className="meta-value">{c2pa.claim_generator}</span>
                              </div>
                            )}
                            {c2pa.issuer && (
                              <div className="meta-row">
                                <span className="meta-key">Issuer</span>
                                <span className="meta-value">{c2pa.issuer}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {typeof displayData.ai_probability === 'number' && (
                      <div>
                        <h4 className="tech-subhead">AI &amp; spectral-sensor analysis</h4>
                        <div className="metadata-grid">
                          <div className="meta-row">
                            <span className="meta-key">Engine</span>
                            <span className="meta-value">{displayData.ai_model || 'Spectral-Sensor Forensics'}</span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">AI likelihood</span>
                            <span className="meta-value">{displayData.ai_probability}/100</span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">Classification</span>
                            <span className="meta-value">{displayData.is_ai_generated ? 'Synthetic / AI suspected' : 'Natural spectral profile'}</span>
                          </div>
                        </div>
                        {Array.isArray(displayData.ai_indicators) && displayData.ai_indicators.length > 0 && (
                          <ul className="ai-indicator-list" style={{ marginTop: '8px', paddingLeft: '18px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                            {displayData.ai_indicators.map((ind, idx) => (
                              <li key={idx}>{ind}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {displayData.clip_coherence && (
                      <div>
                        <h4 className="tech-subhead">CLIP semantic coherence</h4>
                        <div className="metadata-grid">
                          <div className="meta-row">
                            <span className="meta-key">Availability</span>
                            <span className="meta-value">
                              {displayData.clip_coherence.clip_available ? 'Available' : 'Disabled / Unavailable'}
                            </span>
                          </div>
                          <div className="meta-row">
                            <span className="meta-key">Coherence score</span>
                            <span className="meta-value">{displayData.clip_coherence.coherence_score}</span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </details>
              </section>

              {/* 4. Export */}
              <section className="glass-card export-card" aria-labelledby="image-export-heading">
                <h3 id="image-export-heading" className="section-card-title">
                  Export
                </h3>
                {isSample ? (
                  <p className="sample-export-note">
                    <Info size={14} aria-hidden="true" />
                    <span>Upload or scan your own image to export a JSON report or PDF certificate.</span>
                  </p>
                ) : (
                  <div className="export-row">
                    <button type="button" onClick={exportJSON} className="btn btn-secondary btn-sm">
                      Export JSON report
                    </button>
                    <button type="button" onClick={exportPDF} className="btn btn-primary btn-sm">
                      Export PDF certificate
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </div>

      {showCert && result && (
        <CertificateModal result={result} scanType="image" onClose={() => setShowCert(false)} />
      )}
    </div>
  );
}
