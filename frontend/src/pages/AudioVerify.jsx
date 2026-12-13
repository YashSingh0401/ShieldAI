import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Volume2, Play, Pause, LogIn } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../api/client.js';
import { isGuestUser } from '../utils/authSession';
import CertificateModal from '../components/CertificateModal';
import ScanStatus from '../components/scanner/ScanStatus';
import ResultSummary from '../components/scanner/ResultSummary';
import { resolveScanOutcome } from '../utils/scanOutcome';
import '../components/scanner/ScannerLayout.css';
import './AudioVerify.css';

export default function AudioVerify({ user, onVerify }) {
  const navigate = useNavigate();
  const guest = isGuestUser(user);

  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [lastFile, setLastFile] = useState(null);
  const [result, setResult] = useState(null);

  const [audioUrl, setAudioUrl] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showCert, setShowCert] = useState(false);
  const audioRef = useRef(null);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  const exportJSON = () => {
    if (!result) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(result, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute(
      'download',
      `shieldAI_audio_report_${(result.filename || 'audio').replace(/\.[^/.]+$/, '')}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    toast.success('JSON report exported.');
  };

  const togglePlay = () => {
    if (!audioRef.current) return;
    if (audioRef.current.paused) {
      audioRef.current.play();
      setIsPlaying(true);
    } else {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  };

  const handleFile = async (file) => {
    if (!file) return;

    setLastFile(file);
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(URL.createObjectURL(file));
    setIsPlaying(false);

    setLoading(true);
    setScanError(null);
    setResult(null);

    try {
      const data = await api.upload('/verify/audio', file);
      setResult(data);
      const out = resolveScanOutcome('audio', data);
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
      console.error('Audio verification failed:', err);
      const msg =
        err.isAuthError || err.status === 401
          ? 'Sign in with Google to upload and check audio files.'
          : err.message || 'Could not connect to the scan service.';
      setScanError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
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
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const hasPanel = Boolean(loading || scanError || result);
  const outcome = result ? resolveScanOutcome('audio', result) : null;
  const isUnavailable = outcome?.key === 'unavailable';

  const extraChips = [];
  if (result && !isUnavailable && typeof result.pitch_variation === 'number') {
    extraChips.push(`Pitch variation: ${result.pitch_variation}% (${result.pitch_status || '—'})`);
  }
  if (result && result.vocoder_architecture && !isUnavailable) {
    extraChips.push(result.vocoder_architecture);
  }
  if (result && !isUnavailable && typeof result.hf_dropoff_db === 'number' && result.hf_dropoff_db <= -8.5) {
    extraChips.push(`Lossy cutoff: ${result.hf_dropoff_db} dB >16 kHz`);
  }

  return (
    <div className="scanner-page audio-verify-container">
      <header className="page-header">
        <h1 className="page-title">Check audio</h1>
        <p className="page-subtitle">
          Analyze audio files for prosody flatness, high-band compression cutoffs, and synthetic voice patterns. Accepts MP3, WAV, OGG, FLAC, and M4A up to 50 MB.
        </p>
      </header>

      <div className={`scanner-grid ${hasPanel ? '' : 'single-column'}`}>
        {/* Input Column */}
        <div className="scanner-input-col">
          {guest && (
            <div className="guest-upload-notice" role="note">
              <p>
                <strong>Guest mode:</strong> Uploading audio for server-side acoustic analysis requires signing in with Google.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => navigate('/login', { state: { from: '/audio-verify' } })}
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
              <Volume2 size={36} className="upload-icon" aria-hidden="true" />
              <h2>Drop an audio file here</h2>
              <p>MP3, WAV, OGG, FLAC, or M4A · up to 50 MB</p>

              <div className="file-input-wrapper">
                <label className="btn btn-primary" htmlFor="audio-upload">
                  Select audio file
                </label>
                <input
                  type="file"
                  id="audio-upload"
                  accept="audio/*"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleFile(e.target.files[0]);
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
              loadingLabel="Analyzing audio stream…"
              error={scanError}
              onRetry={lastFile ? () => handleFile(lastFile) : null}
            />

            {result && !loading && outcome && (
              <ResultSummary
                outcome={outcome}
                target={result.filename}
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
            )}

            {/* 3. Visual Evidence */}
            {result && !loading && (
              <section className="glass-card evidence-card viewer-card" aria-labelledby="audio-evidence-heading">
                <h3 id="audio-evidence-heading" className="section-card-title">
                  Evidence &amp; playback
                </h3>

                <div className="audio-player-wrapper">
                  <div className="audio-visualizer">
                    <div className="visualizer-bars" aria-hidden="true">
                      {(result?.frequency_spectrum || Array.from({ length: 48 }).map((_, i) => 25 + Math.sin(i * 0.4) * 20)).map(
                        (val, i) => {
                          const barHeight = typeof val === 'number' ? Math.max(8, Math.min(100, val)) : 20;
                          let barColor = 'rgba(56, 189, 248, 0.7)';
                          if (result && !isUnavailable && !result.is_clean) {
                            barColor = i >= 36 ? 'rgba(239, 68, 68, 0.9)' : 'rgba(239, 68, 68, 0.65)';
                          } else if (result && !isUnavailable && result.is_clean) {
                            barColor = i >= 36 ? 'rgba(16, 185, 129, 0.85)' : 'rgba(56, 189, 248, 0.75)';
                          }
                          return (
                            <div
                              key={i}
                              className="visualizer-bar"
                              style={{ height: `${barHeight}%`, background: barColor }}
                            />
                          );
                        }
                      )}
                    </div>
                    {result && !isUnavailable && (
                      <div className="spectrum-legend">
                        <span>50 Hz</span>
                        <span>1–3 kHz (Formants)</span>
                        <span>6–8 kHz (Upper band)</span>
                      </div>
                    )}
                  </div>

                  {audioUrl && (
                    <>
                      <audio
                        ref={audioRef}
                        src={audioUrl}
                        controls
                        onPlay={() => setIsPlaying(true)}
                        onPause={() => setIsPlaying(false)}
                        onEnded={() => setIsPlaying(false)}
                        className="native-audio-control"
                      />

                      <div className="audio-controls">
                        <button
                          type="button"
                          onClick={togglePlay}
                          className="btn btn-secondary btn-sm"
                          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
                        >
                          {isPlaying ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
                          <span>{isPlaying ? 'Pause' : 'Play'}</span>
                        </button>
                        <div className="audio-track-info">
                          <span className="audio-filename">{result ? result.filename : lastFile?.name || 'Selected file'}</span>
                          {result && (
                            <span className="audio-meta">
                              {result.sample_rate} Hz &middot; {result.pitch_status || 'Unknown'}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {result && !loading && (
                  <details className="tech-details-disclosure">
                    <summary>Technical details</summary>
                    <div className="tech-details-body">
                      <div className="metadata-grid">
                        <div className="meta-row">
                          <span className="meta-key">Sample rate</span>
                          <span className="meta-value">{result.sample_rate ?? '—'} Hz</span>
                        </div>
                        <div className="meta-row">
                          <span className="meta-key">Pitch variation</span>
                          <span className="meta-value">
                            {isUnavailable ? 'Unavailable' : `${result.pitch_variation}% (${result.pitch_status})`}
                          </span>
                        </div>
                        <div className="meta-row">
                          <span className="meta-key">Sample rate anomaly</span>
                          <span className="meta-value">{result.sample_rate_anomaly ? 'Yes' : 'No'}</span>
                        </div>
                        {!isUnavailable && (
                          <>
                            <div className="meta-row">
                              <span className="meta-key">HNR</span>
                              <span className="meta-value">{result.hnr_db ?? '—'} dB</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Glottal jitter</span>
                              <span className="meta-value">{result.jitter_pct ?? '—'}%</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Glottal shimmer</span>
                              <span className="meta-value">{result.shimmer_pct ?? '—'}%</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Spectral flux</span>
                              <span className="meta-value">{result.spectral_flux ?? '—'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">HF 6–8 kHz ratio</span>
                              <span className="meta-value">{result.subband_highfreq_ratio ?? '—'}</span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">Voice clone indicator</span>
                              <span className="meta-value">
                                {typeof result.voice_clone_risk === 'number' ? `${result.voice_clone_risk}/100` : '—'}
                              </span>
                            </div>
                            <div className="meta-row">
                              <span className="meta-key">High-band SFM / Drop</span>
                              <span className="meta-value">
                                {result.sfm_highband ?? '—'} / {result.hf_dropoff_db != null ? `${result.hf_dropoff_db} dB` : '—'}
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  </details>
                )}
              </section>
            )}

            {/* 4. Export */}
            {result && !loading && (
              <section className="glass-card export-card" aria-labelledby="audio-export-heading">
                <h3 id="audio-export-heading" className="section-card-title">
                  Export
                </h3>
                <div className="export-row">
                  <button type="button" onClick={exportJSON} className="btn btn-secondary btn-sm">
                    Export JSON report
                  </button>
                  <button type="button" onClick={() => setShowCert(true)} className="btn btn-primary btn-sm">
                    Export PDF summary
                  </button>
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {showCert && result && (
        <CertificateModal result={result} scanType="audio" onClose={() => setShowCert(false)} />
      )}
    </div>
  );
}
