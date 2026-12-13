import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Film, Play, Pause, LogIn } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { isGuestUser } from '../utils/authSession';
import CertificateModal from '../components/CertificateModal';
import ScanStatus from '../components/scanner/ScanStatus';
import ResultSummary from '../components/scanner/ResultSummary';
import { resolveScanOutcome } from '../utils/scanOutcome';
import '../components/scanner/ScannerLayout.css';
import './VideoVerify.css';

export default function VideoVerify({ user, onVerify }) {
  const navigate = useNavigate();
  const guest = isGuestUser(user);

  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [wsProgress, setWsProgress] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [lastFile, setLastFile] = useState(null);
  const [result, setResult] = useState(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [videoUrl, setVideoUrl] = useState(null);
  const [showCert, setShowCert] = useState(false);
  const videoRef = useRef(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const exportJSON = () => {
    if (!result) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute(
      'download',
      `shieldAI_video_report_${(result.filename || 'video').replace(/\.[^/.]+$/, '')}.json`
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

  const verifyVideo = async (file) => {
    if (!file) return;

    setLastFile(file);
    setLoading(true);
    setWsProgress(null);
    setScanError(null);
    setResult(null);
    setIsPlaying(false);

    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(file));

    let ws = null;
    try {
      const wsUrl = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/^http/, 'ws');
      ws = new WebSocket(`${wsUrl}/ws/scan-progress`);
      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'video', filename: file.name }));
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
      const data = await api.upload('/verify/video', file);
      if (ws) ws.close();
      setResult(data);
      const out = resolveScanOutcome('video', data);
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
      console.error('Video verification failed:', err);
      const msg =
        err.isAuthError || err.status === 401
          ? 'Sign in with Google to upload and check video files.'
          : err.message || 'Could not connect to the scan service.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
      setWsProgress(null);
    }
  };

  const toggleVideoPlay = () => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play();
      setIsPlaying(true);
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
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
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      verifyVideo(e.dataTransfer.files[0]);
    }
  };

  const hasPanel = Boolean(loading || scanError || result);
  const outcome = result ? resolveScanOutcome('video', result) : null;

  return (
    <div className="scanner-page video-verify-container">
      <header className="page-header">
        <h1 className="page-title">Check video</h1>
        <p className="page-subtitle">
          Sample video frames across the timeline for compression shifts and temporal inconsistencies. Accepts MP4, WebM, MOV, and AVI up to 50 MB.
        </p>
      </header>

      <div className={`scanner-grid ${hasPanel ? '' : 'single-column'}`}>
        {/* Input Column */}
        <div className="scanner-input-col">
          {guest && (
            <div className="guest-upload-notice" role="note">
              <p>
                <strong>Guest mode:</strong> Uploading videos for server-side frame analysis requires signing in with Google.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => navigate('/login', { state: { from: '/verify-video' } })}
              >
                <LogIn size={14} aria-hidden="true" />
                <span>Sign in</span>
              </button>
            </div>
          )}

          <div
            className={`glass-card drop-zone ${dragActive ? 'active' : ''}`}
            onDragEnter={handleDrag}
            onDragOver={handleDrag}
            onDragLeave={handleDrag}
            onDrop={handleDrop}
          >
            <div className="drop-zone-content">
              <Film size={36} className="upload-icon" aria-hidden="true" />
              <h2>Drop a video here</h2>
              <p>MP4, WebM, MOV, or AVI · up to 50 MB</p>

              <div className="file-input-wrapper">
                <label className="btn btn-primary" htmlFor="video-upload">
                  Select video
                </label>
                <input
                  type="file"
                  id="video-upload"
                  accept="video/*"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      verifyVideo(e.target.files[0]);
                    }
                  }}
                  style={{ display: 'none' }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Report Column: Progress/Error or Outcome -> Findings -> Evidence -> Export */}
        {hasPanel && (
          <div className="scanner-report-col">
            <ScanStatus
              loading={loading}
              loadingLabel="Checking video stream…"
              progress={wsProgress}
              error={scanError}
              onRetry={lastFile ? () => verifyVideo(lastFile) : null}
            />

            {result && !loading && outcome && (
              <>
                <ResultSummary
                  outcome={outcome}
                  target={result.filename}
                  extraBadges={
                    <>
                      {typeof result.ai_analysis?.ai_probability === 'number' && (
                        <span className="outcome-chip">
                          AI frame likelihood: {result.ai_analysis.ai_probability}/100
                        </span>
                      )}
                      {result.temporal_coherence?.uniform_reencode && (
                        <span className="outcome-chip">Uniform re-encode flagged</span>
                      )}
                      {Array.isArray(result.frame_hotspots) && result.frame_hotspots.length > 0 && (
                        <span className="outcome-chip">
                          {result.frame_hotspots.length} spatial region(s) flagged
                        </span>
                      )}
                      {result.c2pa?.has_c2pa && (
                        <span className="outcome-chip">Content credentials: {result.c2pa.verdict}</span>
                      )}
                    </>
                  }
                />

                {/* 3. Visual Evidence */}
                <section className="glass-card evidence-card viewer-card" aria-labelledby="video-evidence-heading">
                  <h3 id="video-evidence-heading" className="section-card-title">
                    Evidence
                  </h3>

                  {videoUrl && (
                    <div className="video-player-mockup">
                      <div className="player-screen">
                        <video
                          ref={videoRef}
                          src={videoUrl}
                          className="real-video-player"
                          onPlay={() => setIsPlaying(true)}
                          onPause={() => setIsPlaying(false)}
                          onEnded={() => setIsPlaying(false)}
                          controls
                        />
                      </div>
                      <div className="player-controls-bar">
                        <button
                          type="button"
                          onClick={toggleVideoPlay}
                          className="btn btn-secondary btn-sm"
                          aria-label={isPlaying ? 'Pause video' : 'Play video'}
                        >
                          {isPlaying ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
                          <span>{isPlaying ? 'Pause' : 'Play'}</span>
                        </button>
                        <div className="controls-meta">
                          <span>{result.metadata?.Duration || '—'}</span>
                          <span>{result.metadata?.['Frame Rate'] || ''}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {Array.isArray(result.timeline) && result.timeline.length > 0 && (
                    <div className="timeline-integrity-section">
                      <div className="section-header">
                        <h4>Timeline segment map</h4>
                        <span className="subtitle">20 sampled frame segments across the stream</span>
                      </div>
                      <div className="timeline-grid-blocks" role="list" aria-label="20 timeline segments">
                        {result.timeline.map((block, idx) => (
                          <div
                            key={idx}
                            role="listitem"
                            className={`timeline-block block-${block.status}`}
                            title={`Segment #${idx + 1}: ${block.status} (${block.risk}% relative shift)`}
                          />
                        ))}
                      </div>
                      <div className="timeline-legend">
                        <span className="legend-item">
                          <span className="legend-dot dot-green" aria-hidden="true" /> Consistent
                        </span>
                        <span className="legend-item">
                          <span className="legend-dot dot-amber" aria-hidden="true" /> Borderline
                        </span>
                        <span className="legend-item">
                          <span className="legend-dot dot-red" aria-hidden="true" /> Elevated compression shift
                        </span>
                      </div>
                    </div>
                  )}

                  {result.temporal_coherence?.frame_ssim_drops?.length > 0 && (
                    <div className="ssim-chart-box">
                      <div className="ssim-header">
                        <span>Per-frame structural similarity (SSIM, higher = more stable)</span>
                      </div>
                      <div className="ssim-bars" role="img" aria-label="Frame-by-frame SSIM stability bars">
                        {result.temporal_coherence.frame_ssim_drops.map((v, i) => {
                          const h = Math.max(8, Math.round(v * 100));
                          const tone = v < 0.85 ? 'var(--danger)' : v < 0.92 ? 'var(--warning)' : 'var(--success)';
                          return (
                            <div
                              key={i}
                              title={`Frame ${i + 1}: SSIM ${v}`}
                              className="ssim-bar"
                              style={{ height: `${h}%`, background: tone }}
                            />
                          );
                        })}
                      </div>
                      <div className="ssim-axis">
                        <span>Frame 1</span>
                        <span>Frame {result.temporal_coherence.frame_ssim_drops.length}</span>
                      </div>
                    </div>
                  )}

                  <details className="tech-details-disclosure">
                    <summary>Technical details</summary>
                    <div className="tech-details-body">
                      {result.metadata && (
                        <div>
                          <h4 className="tech-subhead">Container &amp; codec properties</h4>
                          <div className="metadata-grid">
                            {Object.entries(result.metadata).map(([key, val]) => (
                              <div key={key} className="meta-row">
                                <span className="meta-key">{key}</span>
                                <span className="meta-value">{String(val)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {result.temporal_coherence && (
                        <div>
                          <h4 className="tech-subhead">Temporal coherence metrics</h4>
                          <div className="metadata-grid">
                            <div className="meta-row">
                              <span className="meta-key">Temporal indicator</span>
                              <span className="meta-value">{result.temporal_coherence.temporal_risk}/100</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Jitter score</span>
                              <span className="meta-value">{result.temporal_coherence.jitter_score ?? '—'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Luma variance</span>
                              <span className="meta-value">{result.temporal_coherence.luma_variance ?? '—'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Median / Min SSIM</span>
                              <span className="meta-value">
                                {result.temporal_coherence.median_ssim ?? '—'} / {result.temporal_coherence.min_ssim ?? '—'}
                              </span>
                            </div>
                            {typeof result.temporal_coherence.native_blockiness_16 === 'number' && (
                              <div className="meta-row">
                                <span className="meta-key">16×16 / 8×8 blockiness</span>
                                <span className="meta-value">
                                  {result.temporal_coherence.native_blockiness_16} / {result.temporal_coherence.native_blockiness_8 ?? '—'}
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {result.ai_analysis && (
                        <div>
                          <h4 className="tech-subhead">AI frame forensics</h4>
                          <div className="metadata-grid">
                            <div className="meta-row">
                              <span className="meta-key">Engine</span>
                              <span className="meta-value">{result.ai_analysis.model || 'Spectral-Sensor Forensics'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Mean / Peak AI score</span>
                              <span className="meta-value">
                                {result.ai_analysis.ai_probability}/100 (peak {result.ai_analysis.max_frame_probability ?? result.ai_analysis.ai_probability}/100)
                              </span>
                            </div>
                          </div>
                        </div>
                      )}

                      {Array.isArray(result.frame_hotspots) && result.frame_hotspots.length > 0 && (
                        <div>
                          <h4 className="tech-subhead">Localized spatial frame anomalies</h4>
                          <div className="metadata-grid">
                            {result.frame_hotspots.map((hs, idx) => (
                              <div key={idx} className="meta-row">
                                <span className="meta-key">Region #{idx + 1} · {hs.kind}</span>
                                <span className="meta-value">
                                  {hs.ratio}× · ({Math.round(hs.x * 100)}%, {Math.round(hs.y * 100)}%)
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {result.c2pa && (
                        <div>
                          <h4 className="tech-subhead">C2PA content credentials</h4>
                          <div className="metadata-grid">
                            <div className="meta-row">
                              <span className="meta-key">Verdict</span>
                              <span className="meta-value">{result.c2pa.verdict || 'UNSIGNED_MEDIA'}</span>
                            </div>
                            {result.c2pa.claim_generator && (
                              <div className="meta-row">
                                <span className="meta-key">Claim tool</span>
                                <span className="meta-value">{result.c2pa.claim_generator}</span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </details>
                </section>

                {/* 4. Export */}
                <section className="glass-card export-card" aria-labelledby="video-export-heading">
                  <h3 id="video-export-heading" className="section-card-title">
                    Export
                  </h3>
                  <div className="export-row">
                    <button type="button" onClick={exportJSON} className="btn btn-secondary btn-sm">
                      Export JSON report
                    </button>
                    <button type="button" onClick={exportPDF} className="btn btn-primary btn-sm">
                      Export PDF certificate
                    </button>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </div>

      {showCert && result && (
        <CertificateModal result={result} scanType="video" onClose={() => setShowCert(false)} />
      )}
    </div>
  );
}
