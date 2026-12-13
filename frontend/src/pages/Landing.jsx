import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Search,
  RefreshCw,
  Image as ImageIcon,
  Film,
  Volume2,
  Link as LinkIcon,
  ArrowRight,
  ChevronDown,
  UserCheck,
  Info,
  SlidersHorizontal,
  Sparkles,
  CheckCircle2,
  Activity,
  LogIn,
} from 'lucide-react';
import { api } from '../api/client.js';
import { SAMPLE_IMAGE_REPORT } from '../assets/sampleImageReport.js';
import './Landing.css';

const SAMPLE_LINK_REPORT = {
  target: 'http://account-verify-portal.example/signin',
  outcome: 'High risk indicators found',
  score: 85,
  findings: [
    'Uses unencrypted http:// on a sign-in path',
    'Contains account-verification phrasing in an unofficial domain',
    'Hyphenated domain structure with elevated character randomness (entropy 3.92)',
  ],
  checks: [
    { label: 'Protocol', value: 'HTTP (unencrypted)' },
    { label: 'Domain entropy', value: '3.92' },
    { label: 'Network call', value: 'None (local demo)' },
  ],
};

const SAMPLE_AUDIO_REPORT = {
  filename: 'synthetic_voice_sample.wav',
  outcome: 'Potential risk indicators found',
  score: 65,
  vocoder: 'Neural Vocoder',
  findings: [
    'Unusually flat pitch prosody across voiced segments (4.2 Hz variance)',
    'Sharp high-frequency spectral cutoff near 11.2 kHz',
  ],
  checks: [
    { label: 'Pitch variation', value: '4.2 Hz (Flat)' },
    { label: 'HNR clarity', value: '31.2 dB' },
    { label: 'Network call', value: 'None (local demo)' },
  ],
  spectrum: [
    28, 42, 68, 86, 94, 82, 74, 88, 79, 64, 58, 72,
    60, 48, 36, 26, 22, 18, 12, 10, 8, 7, 6, 5,
  ],
};

const QUICK_EXAMPLE_URLS = [
  { label: 'Safe domain', value: 'https://example.com' },
  { label: 'Suspicious HTTP', value: 'http://account-verify-portal.example/signin' },
];

const HERO_CYCLE_STEPS = [
  { tag: 'URL', label: 'Inspecting links & domain entropy', tone: 'accent' },
  { tag: 'ELA', label: 'Comparing JPEG Error Levels', tone: 'purple' },
  { tag: 'VID', label: 'Scanning video frame coherence', tone: 'amber' },
  { tag: 'AUD', label: 'Analyzing synthetic voice prosody', tone: 'emerald' },
];

const MODALITY_CARDS = [
  {
    key: 'link',
    title: 'Links',
    desc: 'Checks protocol security, character randomness, lookalike domains, and optional threat-feed records.',
    action: 'Check a link',
    path: '/scan-link',
    tone: 'accent',
    tag: 'Instant · No sign-in',
    Icon: LinkIcon,
  },
  {
    key: 'image',
    title: 'Images',
    desc: 'Compares JPEG re-compression error levels (ELA), metadata headers, and sensor noise consistency.',
    action: 'Inspect an image',
    path: '/verify-image',
    tone: 'purple',
    tag: 'JPEG / PNG / WebP',
    Icon: ImageIcon,
  },
  {
    key: 'video',
    title: 'Video',
    desc: 'Samples frames across the timeline to surface sudden compression shifts and inter-frame inconsistencies.',
    action: 'Inspect a video',
    path: '/verify-video',
    tone: 'amber',
    tag: 'MP4 / MOV / WebM',
    Icon: Film,
  },
  {
    key: 'audio',
    title: 'Audio',
    desc: 'Inspects prosody variation, high-band cutoffs, and acoustic patterns common in synthetic voices.',
    action: 'Inspect audio',
    path: '/audio-verify',
    tone: 'emerald',
    tag: 'WAV / MP3 / OGG',
    Icon: Volume2,
  },
];

const FAQ_ITEMS = [
  {
    q: 'Is ShieldAI free to use?',
    a: 'Yes. Link checks work right away on this page, and you can explore the image, video, and audio tools without a paid subscription.',
  },
  {
    q: 'Does a low-risk score guarantee a link or file is safe?',
    a: 'No. ShieldAI reports heuristic indicators—not proof. A clean result means no obvious red flags were detected by our rules, so always verify sensitive requests through a trusted channel.',
  },
  {
    q: 'What happens if I try as guest vs. signing in?',
    a: 'Guest mode opens the console and scanner tools immediately without an account. Signing in with Google lets you upload media for server-side analysis and save private scan history.',
  },
  {
    q: 'Can I export scan results?',
    a: 'Yes. Completed checks in the scanner workspace can be exported as JSON or printed/saved as a formatted report.',
  },
];

function computeShannonEntropy(str) {
  if (!str) return 0;
  const counts = {};
  for (let i = 0; i < str.length; i++) {
    counts[str[i]] = (counts[str[i]] || 0) + 1;
  }
  let entropy = 0;
  const len = str.length;
  for (const count of Object.values(counts)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function getLiveUrlTelemetry(raw) {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const explicitScheme = /^https?:\/\//i.test(trimmed);
    const parsed = new URL(explicitScheme ? trimmed : `https://${trimmed}`);
    if (!parsed.hostname || (!parsed.hostname.includes('.') && parsed.hostname !== 'localhost')) {
      return null;
    }
    const protocol = parsed.protocol === 'http:' ? 'HTTP (unencrypted)' : 'HTTPS';
    const entropy = computeShannonEntropy(parsed.hostname).toFixed(2);
    const pathLen = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.length : 0;
    return {
      host: parsed.hostname,
      protocol,
      isUnencrypted: parsed.protocol === 'http:',
      entropy,
      pathDetail: pathLen > 0 ? `${pathLen} chars in path` : 'Root path',
    };
  } catch {
    return null;
  }
}

function validateQuickUrl(rawValue) {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { ok: false, message: 'Enter a link to check, such as https://example.com.' };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, message: 'Links cannot contain spaces. Check the address and try again.' };
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('file:')) {
    return { ok: false, message: 'Only web links (http:// or https://) can be checked.' };
  }

  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    const host = parsed.hostname;
    if (!host || (!host.includes('.') && host !== 'localhost')) {
      return { ok: false, message: 'Enter a valid domain or web link, such as https://example.com.' };
    }
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, message: 'Enter a valid domain or web link, such as https://example.com.' };
  }
}

function getFailureDetail(err) {
  if (!err) return '';
  if (err.message === 'malformed_response') {
    return 'The scan service returned an unexpected response.';
  }
  if (err.status === 429) {
    return 'Rate limit reached. Wait a moment before checking another link.';
  }
  if (err.status >= 500) {
    return 'The link-checking service is temporarily unavailable.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline.';
  }
  if (err.name === 'TypeError') {
    return 'Could not reach the scan service.';
  }
  return '';
}

function getOutcomeMeta(levelClass) {
  if (levelClass === 'safe') {
    return {
      variant: 'safe',
      title: 'No obvious risk indicators found',
      Icon: ShieldCheck,
    };
  }
  if (levelClass === 'suspicious') {
    return {
      variant: 'warning',
      title: 'Potential risk indicators found',
      Icon: AlertTriangle,
    };
  }
  return {
    variant: 'phish',
    title: 'High risk indicators found',
    Icon: ShieldAlert,
  };
}

function handleSpotlightMove(e) {
  const el = e.currentTarget;
  const rect = el.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const rx = ((y / rect.height) - 0.5) * -3.2;
  const ry = ((x / rect.width) - 0.5) * 3.2;
  el.style.setProperty('--mx', `${x.toFixed(1)}px`);
  el.style.setProperty('--my', `${y.toFixed(1)}px`);
  el.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
  el.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
}

function handleSpotlightLeave(e) {
  const el = e.currentTarget;
  el.style.removeProperty('--rx');
  el.style.removeProperty('--ry');
}

function ModalityMiniVisual({ kind }) {
  if (kind === 'link') {
    return (
      <div className="modality-mini-vis vis-link" aria-hidden="true">
        <span className="vis-chip">HTTPS</span>
        <span className="vis-chip">ENTROPY</span>
        <span className="vis-chip">CT-LOG</span>
        <span className="vis-link-bar">
          <span className="vis-link-fill" />
        </span>
      </div>
    );
  }
  if (kind === 'image') {
    return (
      <div className="modality-mini-vis vis-image" aria-hidden="true">
        <div className="vis-ela-grid">
          <span className="ela-splice-zone" />
          <span className="ela-laser-sweep" />
        </div>
      </div>
    );
  }
  if (kind === 'video') {
    return (
      <div className="modality-mini-vis vis-video" aria-hidden="true">
        <div className="vis-frames-row">
          <span className="vframe" />
          <span className="vframe" />
          <span className="vframe flagged" />
          <span className="vframe" />
          <span className="vframe" />
          <span className="vframe-playhead" />
        </div>
      </div>
    );
  }
  return (
    <div className="modality-mini-vis vis-audio" aria-hidden="true">
      {Array.from({ length: 14 }).map((_, idx) => (
        <span
          key={idx}
          className="vaudio-bar"
          style={{ animationDelay: `${(idx % 5) * 0.14}s` }}
        />
      ))}
    </div>
  );
}

function AnimatedSampleRing({ score, tone = 'danger' }) {
  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (Math.max(0, Math.min(100, score)) / 100) * circumference;

  return (
    <div className={`sample-ring-wrap tone-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 64 64" className="sample-ring-svg">
        <circle cx="32" cy="32" r={radius} className="sample-ring-track" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          className="sample-ring-arc"
          style={{
            strokeDasharray: circumference,
            strokeDashoffset: dashOffset,
          }}
        />
      </svg>
      <span className="sample-ring-num">{score}</span>
    </div>
  );
}

export default function Landing({ user, isGuest = false, onEnterGuest }) {
  const navigate = useNavigate();

  const [quickUrl, setQuickUrl] = useState('');
  const [scanState, setScanState] = useState('idle'); // 'idle' | 'submitting' | 'success' | 'error'
  const [scanResult, setScanResult] = useState(null);
  const [scanError, setScanError] = useState(null);
  const [openFaq, setOpenFaq] = useState(null);
  const [demoTab, setDemoTab] = useState('link'); // 'link' | 'image' | 'audio'
  const [demoSplitPos, setDemoSplitPos] = useState(50);
  const [heroCycleIdx, setHeroCycleIdx] = useState(0);

  const requestIdRef = useRef(0);
  const inFlightRef = useRef(false);

  const liveTelemetry = useMemo(() => getLiveUrlTelemetry(quickUrl), [quickUrl]);
  const activeHeroStep = HERO_CYCLE_STEPS[heroCycleIdx % HERO_CYCLE_STEPS.length];

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      if (!document.hidden) {
        setHeroCycleIdx((prev) => (prev + 1) % HERO_CYCLE_STEPS.length);
      }
    }, 2600);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('shieldai:scan-state', {
        detail: { active: scanState === 'submitting' },
      })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('shieldai:scan-state', { detail: { active: false } })
      );
    };
  }, [scanState]);

  // Subtle non-blocking section entrance observer
  useEffect(() => {
    const sections = Array.from(document.querySelectorAll('.landing-reveal'));
    if (!sections.length) return undefined;

    if (
      typeof IntersectionObserver === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      sections.forEach((s) => s.classList.add('is-visible'));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
    );

    sections.forEach((s) => observer.observe(s));
    return () => observer.disconnect();
  }, []);

  const isSignedInAccount = Boolean(user && !isGuest);

  const handleOpenConsole = () => {
    if (isSignedInAccount) {
      navigate('/dashboard');
      return;
    }
    if (onEnterGuest) {
      onEnterGuest('/dashboard');
    } else {
      navigate('/login');
    }
  };

  const handleShortcut = (path) => {
    if (isSignedInAccount) {
      navigate(path);
      return;
    }
    if (onEnterGuest) {
      onEnterGuest(path);
    } else {
      navigate('/login', { state: { from: path } });
    }
  };

  const runQuickScan = async (rawInput) => {
    if (inFlightRef.current) return;

    const validation = validateQuickUrl(rawInput);
    if (!validation.ok) {
      setScanResult(null);
      setScanError({
        headline: validation.message,
        detail: '',
      });
      setScanState('error');
      return;
    }

    inFlightRef.current = true;
    const reqId = ++requestIdRef.current;

    setScanResult(null);
    setScanError(null);
    setScanState('submitting');

    try {
      const data = await api.get('/verify/url', { url: validation.value });
      if (reqId !== requestIdRef.current) return;

      const isValidShape =
        data &&
        typeof data === 'object' &&
        !Array.isArray(data) &&
        typeof data.risk_score === 'number' &&
        Number.isFinite(data.risk_score) &&
        data.risk_score >= 0 &&
        data.risk_score <= 100 &&
        typeof data.levelClass === 'string' &&
        ['safe', 'suspicious', 'phishing'].includes(data.levelClass);

      if (!isValidShape) {
        throw new Error('malformed_response');
      }

      setScanResult({
        domain: data.domain || validation.value,
        url: data.url || validation.value,
        riskScore: Math.round(data.risk_score),
        levelClass: data.levelClass,
        flags: Array.isArray(data.flags) ? data.flags : [],
        coverage: data.coverage || null,
      });
      setScanState('success');
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      console.error('Quick scan failed:', err);
      setScanResult(null);
      setScanError({
        headline: "Couldn't check this link. Try again.",
        detail: getFailureDetail(err),
      });
      setScanState('error');
    } finally {
      if (reqId === requestIdRef.current) {
        inFlightRef.current = false;
      }
    }
  };

  const handleQuickScan = (e) => {
    e.preventDefault();
    runQuickScan(quickUrl);
  };

  const outcome = scanResult ? getOutcomeMeta(scanResult.levelClass) : null;
  const OutcomeIcon = outcome?.Icon || ShieldCheck;

  return (
    <div className="landing-page-wrapper">
      <div className="landing-ambient-gradient" aria-hidden="true" />
      <div className="hero-spotlight-stage" aria-hidden="true" />

      <header className="landing-header-bar">
        <div className="header-left">
          <Link to="/" className="landing-brand">
            <div className="brand-logo-container">
              <ShieldCheck className="brand-logo-svg" size={18} />
            </div>
            <div className="brand-wordmark">
              <span className="brand-title">
                Shield<span className="brand-highlight">.AI</span>
              </span>
              <span className="brand-subtag">Link &amp; Media Inspection</span>
            </div>
          </Link>
        </div>

        <nav className="landing-header-nav" aria-label="Page sections">
          <a href="#sample-demo">Sample report</a>
          <a href="#how-it-works">How it works</a>
          <a href="#limitations">Limitations</a>
          <a href="#faq">FAQ</a>
        </nav>

        <div className="header-right">
          {isSignedInAccount ? (
            <button
              type="button"
              onClick={() => navigate('/dashboard')}
              className="landing-nav-secondary-btn"
            >
              <span>Open console</span>
              <ArrowRight size={14} />
            </button>
          ) : (
            <Link to="/login" className="landing-nav-secondary-btn">
              <LogIn size={14} className="signin-lead-icon" aria-hidden="true" />
              <span>Sign in</span>
              <ArrowRight size={14} className="signin-arrow-icon" aria-hidden="true" />
            </Link>
          )}
        </div>
      </header>

      <main className="landing-main">
        {/* Hero & Above-the-fold Scanner */}
        <section className="hero-section" aria-labelledby="hero-heading">
          {/* Wide Spectral Horizon Ribbon behind Hero Title */}
          <div
            className={`hero-spectral-ribbon ${scanState === 'submitting' ? 'scanning' : ''}`}
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 1200 220"
              preserveAspectRatio="none"
              className="spectral-svg"
            >
              <defs>
                <linearGradient id="specWaveCyan" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(56, 189, 248, 0)" />
                  <stop offset="28%" stopColor="rgba(56, 189, 248, 0.34)" />
                  <stop offset="50%" stopColor="rgba(125, 211, 252, 0.52)" />
                  <stop offset="72%" stopColor="rgba(99, 102, 241, 0.34)" />
                  <stop offset="100%" stopColor="rgba(99, 102, 241, 0)" />
                </linearGradient>
                <linearGradient id="specWaveIndigo" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(99, 102, 241, 0)" />
                  <stop offset="35%" stopColor="rgba(99, 102, 241, 0.28)" />
                  <stop offset="65%" stopColor="rgba(56, 189, 248, 0.28)" />
                  <stop offset="100%" stopColor="rgba(56, 189, 248, 0)" />
                </linearGradient>
              </defs>
              <path
                className="spectral-path wave-a"
                d="M 0 140 Q 150 75 300 132 T 600 116 T 900 138 T 1200 110"
                fill="none"
                stroke="url(#specWaveCyan)"
                strokeWidth="1.6"
              />
              <path
                className="spectral-path wave-b"
                d="M 0 118 Q 180 175 360 118 T 720 144 T 1080 105 T 1200 135"
                fill="none"
                stroke="url(#specWaveIndigo)"
                strokeWidth="1.25"
              />
              <path
                className="spectral-path wave-c"
                d="M 0 164 Q 200 120 400 160 T 800 128 T 1200 162"
                fill="none"
                stroke="url(#specWaveCyan)"
                strokeWidth="0.9"
                strokeDasharray="6 6"
              />
            </svg>
            {scanState === 'submitting' && <span className="cal-scan-pulse" />}
          </div>

          <div className="hero-badge-stack">
            <div
              className={`hero-reticle-crest ${scanState === 'submitting' ? 'scanning' : ''}`}
              aria-hidden="true"
            >
              <span className="reticle-arc arc-outer" />
              <span className="reticle-arc arc-inner" />
              <span className="reticle-core">
                <ShieldCheck size={22} className="hero-emblem-icon" />
              </span>
            </div>

            <div className={`hero-eyebrow-pill tone-${activeHeroStep.tone}`}>
              <span className="eyebrow-dot" aria-hidden="true" />
              <span key={activeHeroStep.tag} className="eyebrow-cycle-text">
                {activeHeroStep.label}
              </span>
              <span className="eyebrow-mode-tag">{activeHeroStep.tag}</span>
            </div>
          </div>

          <div className="hero-text-block">
            <h1 id="hero-heading" className="hero-main-title">
              Check a suspicious <span className="hero-title-accent">link or file.</span>
            </h1>
            <p className="hero-sub-title">
              Look for signs of phishing or manipulation in links, images, video, and audio.
            </p>
          </div>

          <div
            className={`quick-scan-widget ${scanState === 'submitting' ? 'is-scanning' : ''}`}
            onMouseMove={handleSpotlightMove}
            onMouseLeave={handleSpotlightLeave}
          >
            <div className="widget-beam-border" aria-hidden="true" />

            <div className="scanner-choices-row">
              <div className="scanner-shortcuts" role="navigation" aria-label="Scanner tools">
                <span className="scanner-chip active" aria-current="page">
                  <LinkIcon size={15} aria-hidden="true" />
                  <span>Link</span>
                </span>
                <button
                  type="button"
                  className="scanner-chip"
                  onClick={() => handleShortcut('/verify-image')}
                >
                  <ImageIcon size={15} aria-hidden="true" />
                  <span>Image</span>
                </button>
                <button
                  type="button"
                  className="scanner-chip"
                  onClick={() => handleShortcut('/verify-video')}
                >
                  <Film size={15} aria-hidden="true" />
                  <span>Video</span>
                </button>
                <button
                  type="button"
                  className="scanner-chip"
                  onClick={() => handleShortcut('/audio-verify')}
                >
                  <Volume2 size={15} aria-hidden="true" />
                  <span>Audio</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleOpenConsole}
                className="guest-entry-btn"
              >
                <UserCheck size={15} aria-hidden="true" />
                <span>{isSignedInAccount ? 'Open console' : 'Try as guest'}</span>
              </button>
            </div>

            <form onSubmit={handleQuickScan} className="quick-scan-form" noValidate>
              <div className="quick-scan-field-group">
                <label htmlFor="quick-url-input" className="quick-scan-label">
                  Link to check
                </label>
                <div className="quick-scan-controls">
                  <input
                    id="quick-url-input"
                    type="text"
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="https://example.com or paste a suspicious link"
                    value={quickUrl}
                    onChange={(e) => setQuickUrl(e.target.value)}
                    className="quick-scan-input"
                    aria-invalid={scanState === 'error'}
                    aria-describedby={
                      scanState === 'error'
                        ? 'quick-scan-error'
                        : scanState === 'success'
                        ? 'quick-scan-verdict'
                        : undefined
                    }
                  />
                  <button
                    type="submit"
                    className="quick-scan-btn"
                    disabled={scanState === 'submitting'}
                  >
                    {scanState === 'submitting' ? (
                      <RefreshCw size={16} className="spinner-icon" aria-hidden="true" />
                    ) : (
                      <Search size={16} aria-hidden="true" />
                    )}
                    <span>{scanState === 'submitting' ? 'Checking…' : 'Check link'}</span>
                  </button>
                </div>
              </div>
            </form>

            {liveTelemetry && scanState !== 'submitting' && (
              <div className="live-preflight-strip" aria-label="Local pre-flight preview">
                <span className="preflight-tag">
                  <Activity size={12} aria-hidden="true" />
                  <span>Pre-flight</span>
                </span>
                <span className={`preflight-chip ${liveTelemetry.isUnencrypted ? 'warn' : ''}`}>
                  {liveTelemetry.protocol}
                </span>
                <span className="preflight-chip">Entropy {liveTelemetry.entropy}</span>
                <span className="preflight-chip">{liveTelemetry.pathDetail}</span>
              </div>
            )}

            <div className="quick-examples-row">
              <span className="quick-examples-label">Fill example:</span>
              <div className="quick-examples-chips">
                {QUICK_EXAMPLE_URLS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="quick-example-btn"
                    onClick={() => setQuickUrl(item.value)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {scanState === 'submitting' && (
              <div className="quick-scan-loading" role="status" aria-live="polite">
                <div className="bar-loader" aria-hidden="true">
                  <div className="bar-loader-fill" />
                </div>
                <span className="loading-text">Checking link…</span>
              </div>
            )}

            {scanState === 'error' && scanError && (
              <div
                id="quick-scan-error"
                className="quick-scan-result error"
                role="alert"
                aria-live="assertive"
              >
                <AlertTriangle size={18} className="result-status-icon" aria-hidden="true" />
                <div className="result-details">
                  <span className="result-summary">{scanError.headline}</span>
                  {scanError.detail && <span className="result-subdetail">{scanError.detail}</span>}
                </div>
                <button
                  type="button"
                  className="result-retry-btn"
                  onClick={() => runQuickScan(quickUrl)}
                >
                  Try again
                </button>
              </div>
            )}

            {scanState === 'success' && scanResult && outcome && (
              <div
                id="quick-scan-verdict"
                className={`quick-scan-result ${outcome.variant}`}
                role="status"
                aria-live="polite"
              >
                <OutcomeIcon size={18} className="result-status-icon" aria-hidden="true" />
                <div className="result-details">
                  <div className="result-top-row">
                    <span className="result-summary">{outcome.title}</span>
                    <span className="result-score-pill">
                      Indicator: {scanResult.riskScore}/100
                    </span>
                  </div>
                  <span className="result-domain">{scanResult.domain}</span>
                  {scanResult.flags.length > 0 && (
                    <ul className="result-flags-list">
                      {scanResult.flags.slice(0, 3).map((flag, idx) => (
                        <li key={idx}>{flag.text || String(flag)}</li>
                      ))}
                    </ul>
                  )}
                  {scanResult.coverage?.is_partial && (
                    <p className="result-coverage-note">
                      <strong>Partial coverage:</strong> {scanResult.coverage.summary}
                    </p>
                  )}
                  <div className="result-footer-row">
                    <span className="result-disclaimer">
                      Heuristic indicator only — not proof of safety or fraud.
                    </span>
                    <button
                      type="button"
                      className="result-full-link"
                      onClick={() => handleShortcut('/scan-link')}
                    >
                      Open full link scanner
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <ul className="hero-trust-strip" aria-label="Highlights">
            <li>
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Instant link checks without an account</span>
            </li>
            <li>
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Interactive before/after image ELA compare</span>
            </li>
            <li>
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>Unavailable analyses reported honestly</span>
            </li>
          </ul>
        </section>

        {/* Labeled Local Sample Report Showcase (Zero API Calls) */}
        <section
          id="sample-demo"
          className="landing-section landing-reveal"
          aria-labelledby="sample-report-heading"
        >
          <div className="section-header-row">
            <div className="section-header-block">
              <span className="sample-label-pill">Sample report · Local demo</span>
              <h2 id="sample-report-heading" className="section-title">
                What a scan result looks like
              </h2>
              <p className="section-subtitle">
                Static examples using local demo assets — no network request was made.
              </p>
            </div>

            <div className="demo-switcher" role="tablist" aria-label="Sample report previews">
              <button
                type="button"
                role="tab"
                aria-selected={demoTab === 'link'}
                className={`demo-tab-btn ${demoTab === 'link' ? 'active' : ''}`}
                onClick={() => setDemoTab('link')}
              >
                <LinkIcon size={14} aria-hidden="true" />
                <span>Link inspection</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={demoTab === 'image'}
                className={`demo-tab-btn ${demoTab === 'image' ? 'active' : ''}`}
                onClick={() => setDemoTab('image')}
              >
                <SlidersHorizontal size={14} aria-hidden="true" />
                <span>Image ELA compare</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={demoTab === 'audio'}
                className={`demo-tab-btn ${demoTab === 'audio' ? 'active' : ''}`}
                onClick={() => setDemoTab('audio')}
              >
                <Volume2 size={14} aria-hidden="true" />
                <span>Voice spectrum</span>
              </button>
            </div>
          </div>

          {demoTab === 'link' && (
            <div
              className="sample-report-card spotlight-surface"
              onMouseMove={handleSpotlightMove}
              onMouseLeave={handleSpotlightLeave}
            >
              <div className="sample-report-outcome">
                <div className="sample-outcome-left">
                  <ShieldAlert size={18} className="sample-outcome-icon" aria-hidden="true" />
                  <div>
                    <div className="sample-outcome-title">{SAMPLE_LINK_REPORT.outcome}</div>
                    <div className="sample-outcome-target">{SAMPLE_LINK_REPORT.target}</div>
                  </div>
                </div>
                <div className="sample-outcome-score-group">
                  <AnimatedSampleRing score={SAMPLE_LINK_REPORT.score} tone="danger" />
                  <div className="sample-score-badge">
                    Indicator score: {SAMPLE_LINK_REPORT.score}/100
                  </div>
                </div>
              </div>

              <div className="sample-report-columns">
                <div className="sample-findings-block">
                  <h3>What the scan found</h3>
                  <ul>
                    {SAMPLE_LINK_REPORT.findings.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="sample-checks-block">
                  <h3>Key checks</h3>
                  <dl className="sample-checks-list">
                    {SAMPLE_LINK_REPORT.checks.map((row) => (
                      <div key={row.label} className="sample-check-row">
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>

              <p className="sample-disclaimer">
                <Info size={14} aria-hidden="true" />
                <span>
                  Scores are heuristic indicators for investigation, not proof or calibrated probabilities.
                </span>
              </p>
            </div>
          )}

          {demoTab === 'image' && (
            <div
              className="sample-report-card sample-image-demo-card spotlight-surface"
              onMouseMove={handleSpotlightMove}
              onMouseLeave={handleSpotlightLeave}
            >
              <div className="sample-report-outcome tone-warn">
                <div className="sample-outcome-left">
                  <AlertTriangle size={18} className="sample-outcome-icon warn" aria-hidden="true" />
                  <div>
                    <div className="sample-outcome-title">Potential risk indicators found</div>
                    <div className="sample-outcome-target">{SAMPLE_IMAGE_REPORT.filename}</div>
                  </div>
                </div>
                <div className="sample-outcome-score-group">
                  <AnimatedSampleRing score={SAMPLE_IMAGE_REPORT.risk_score} tone="warn" />
                  <div className="sample-score-badge warn">
                    Indicator score: {SAMPLE_IMAGE_REPORT.risk_score}/100
                  </div>
                </div>
              </div>

              <div className="sample-image-demo-grid">
                <div className="sample-image-compare-box">
                  <div className="sample-compare-toolbar">
                    <span>Before / after ELA splice preview</span>
                    <label htmlFor="landing-demo-split" className="sample-split-label">
                      Split: {demoSplitPos}%
                    </label>
                  </div>
                  <div className="sample-split-stage">
                    <img
                      src={SAMPLE_IMAGE_REPORT.original}
                      alt="Original calibration scene"
                      className="sample-split-img"
                    />
                    <img
                      src={SAMPLE_IMAGE_REPORT.ela}
                      alt="Error Level Analysis map highlighting the spliced box"
                      className="sample-split-img sample-split-overlay"
                      style={{ clipPath: `inset(0 ${100 - demoSplitPos}% 0 0)` }}
                    />
                    <div
                      className="sample-split-divider"
                      style={{ left: `${demoSplitPos}%` }}
                      aria-hidden="true"
                    />
                  </div>
                  <input
                    id="landing-demo-split"
                    type="range"
                    min="0"
                    max="100"
                    value={demoSplitPos}
                    onChange={(e) => setDemoSplitPos(Number(e.target.value))}
                    className="sample-split-slider"
                    aria-label="Adjust before and after ELA comparison split"
                  />
                </div>

                <div className="sample-image-meta-col">
                  <div className="sample-findings-block">
                    <h3>What the scan found</h3>
                    <ul>
                      {SAMPLE_IMAGE_REPORT.anomalies.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="sample-checks-block">
                    <h3>Key checks</h3>
                    <dl className="sample-checks-list">
                      <div className="sample-check-row">
                        <dt>Synthetic texture</dt>
                        <dd>{SAMPLE_IMAGE_REPORT.ai_probability}/100</dd>
                      </div>
                      <div className="sample-check-row">
                        <dt>Resolution</dt>
                        <dd>900 × 600</dd>
                      </div>
                      <div className="sample-check-row">
                        <dt>Network call</dt>
                        <dd>None (local asset)</dd>
                      </div>
                    </dl>
                  </div>

                  <button
                    type="button"
                    className="demo-open-tool-btn"
                    onClick={() => handleShortcut('/verify-image')}
                  >
                    <span>Try with your own image</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <p className="sample-disclaimer">
                <Info size={14} aria-hidden="true" />
                <span>
                  Scores are heuristic indicators for investigation, not proof or calibrated probabilities.
                </span>
              </p>
            </div>
          )}

          {demoTab === 'audio' && (
            <div
              className="sample-report-card spotlight-surface"
              onMouseMove={handleSpotlightMove}
              onMouseLeave={handleSpotlightLeave}
            >
              <div className="sample-report-outcome tone-warn">
                <div className="sample-outcome-left">
                  <Volume2 size={18} className="sample-outcome-icon warn" aria-hidden="true" />
                  <div>
                    <div className="sample-outcome-title">{SAMPLE_AUDIO_REPORT.outcome}</div>
                    <div className="sample-outcome-target">{SAMPLE_AUDIO_REPORT.filename}</div>
                  </div>
                </div>
                <div className="sample-outcome-score-group">
                  <AnimatedSampleRing score={SAMPLE_AUDIO_REPORT.score} tone="warn" />
                  <div className="sample-score-badge warn">
                    Indicator score: {SAMPLE_AUDIO_REPORT.score}/100
                  </div>
                </div>
              </div>

              <div className="sample-image-demo-grid">
                <div className="sample-audio-vis-box">
                  <div className="sample-compare-toolbar">
                    <span>Acoustic frequency roll-off preview</span>
                    <span className="sample-split-label">{SAMPLE_AUDIO_REPORT.vocoder}</span>
                  </div>
                  <div className="sample-spectrum-bars" aria-hidden="true">
                    {SAMPLE_AUDIO_REPORT.spectrum.map((pct, idx) => (
                      <div key={idx} className="sample-spec-col">
                        <span
                          className={`sample-spec-bar ${idx >= 16 ? 'cutoff' : ''}`}
                          style={{
                            height: `${pct}%`,
                            animationDelay: `${idx * 0.04}s`,
                          }}
                        />
                      </div>
                    ))}
                  </div>
                  <div className="sample-spectrum-axis">
                    <span>0 kHz</span>
                    <span>Low-mid voice</span>
                    <span>11.2 kHz roll-off</span>
                  </div>
                </div>

                <div className="sample-image-meta-col">
                  <div className="sample-findings-block">
                    <h3>What the scan found</h3>
                    <ul>
                      {SAMPLE_AUDIO_REPORT.findings.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="sample-checks-block">
                    <h3>Key checks</h3>
                    <dl className="sample-checks-list">
                      {SAMPLE_AUDIO_REPORT.checks.map((row) => (
                        <div key={row.label} className="sample-check-row">
                          <dt>{row.label}</dt>
                          <dd>{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>

                  <button
                    type="button"
                    className="demo-open-tool-btn"
                    onClick={() => handleShortcut('/audio-verify')}
                  >
                    <span>Try with an audio clip</span>
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <p className="sample-disclaimer">
                <Info size={14} aria-hidden="true" />
                <span>
                  Scores are heuristic indicators for investigation, not proof or calibrated probabilities.
                </span>
              </p>
            </div>
          )}
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="landing-section landing-reveal"
          aria-labelledby="how-it-works-heading"
        >
          <div className="section-header-block">
            <span className="sample-label-pill subtle-pill">
              <Sparkles size={12} aria-hidden="true" />
              <span>Four inspection paths</span>
            </span>
            <h2 id="how-it-works-heading" className="section-title">
              How it works
            </h2>
            <p className="section-subtitle">
              Pick the tool that matches what you want to check.
            </p>
          </div>

          <div className="how-grid">
            {MODALITY_CARDS.map(({ key, title, desc, action, path, tone, tag, Icon }) => (
              <article
                key={key}
                className="how-card spotlight-surface"
                onMouseMove={handleSpotlightMove}
                onMouseLeave={handleSpotlightLeave}
              >
                <div className="how-card-top">
                  <span className={`how-icon-badge tone-${tone}`}>
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <span className="how-card-tag">{tag}</span>
                </div>
                <h3>{title}</h3>
                <p>{desc}</p>
                <ModalityMiniVisual kind={key} />
                <button
                  type="button"
                  className="how-card-link"
                  onClick={() => handleShortcut(path)}
                >
                  <span>{action}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </article>
            ))}
          </div>

          <details className="methodology-details">
            <summary>Methods &amp; benchmark context</summary>
            <div className="methodology-body">
              <p>
                ShieldAI combines lexical/CT-log URL checks and threat-feed reporting, tiled Error Level Analysis (ELA) and PRNU/C2PA/CLIP inspection, video macroblock/overlay/temporal checks, and wideband DSP acoustic prosody analysis.
              </p>
              <p>
                <strong>Benchmark context:</strong> Against the labeled synthetic datasets in <code>BENCHMARKS.md</code> (70 test cases across Image, Video, Audio, and URL suites), all four engines achieved 1.00 calibration F1 at their operating thresholds (40–50). These figures are regression calibration checks on synthetic generators, not proof of real-world accuracy.
              </p>
            </div>
          </details>
        </section>

        {/* Limitations & FAQ Split */}
        <div className="landing-bottom-split landing-reveal">
          <section id="limitations" className="landing-split-col" aria-labelledby="limitations-heading">
            <div className="section-header-block">
              <h2 id="limitations-heading" className="section-title">
                Limitations
              </h2>
            </div>

            <div
              className="limitations-card spotlight-surface"
              onMouseMove={handleSpotlightMove}
              onMouseLeave={handleSpotlightLeave}
            >
              <ul>
                <li>
                  <strong>Indicators, not proof:</strong> A low-risk result does not guarantee authenticity, and a flagged score does not prove fraud or tampering.
                </li>
                <li>
                  <strong>Re-compressed or stripped media:</strong> Social platforms strip EXIF data and re-encode uploads, which can trigger compression alerts on benign files.
                </li>
                <li>
                  <strong>Unavailable analyses:</strong> If a video or audio container cannot be decoded, ShieldAI marks the result unavailable rather than assuming it is clean.
                </li>
                <li>
                  <strong>Media uploads require sign-in:</strong> Quick link checks work immediately without an account; uploading files for server-side media analysis requires signing in with Google.
                </li>
              </ul>
            </div>
          </section>

          <section id="faq" className="landing-split-col" aria-labelledby="faq-heading">
            <div className="section-header-block">
              <h2 id="faq-heading" className="section-title">
                Frequently asked questions
              </h2>
            </div>

            <div className="faq-list">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q} className={`faq-item ${isOpen ? 'open' : ''}`}>
                    <button
                      type="button"
                      className="faq-question-btn"
                      aria-expanded={isOpen}
                      aria-controls={`faq-answer-${idx}`}
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        size={16}
                        className={`faq-chevron ${isOpen ? 'rotated' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                    {isOpen && (
                      <div id={`faq-answer-${idx}`} className="faq-answer">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </main>

      <footer className="legal-footer-bar">
        <div className="footer-left-brand">
          <ShieldCheck size={16} className="brand-logo-svg" aria-hidden="true" />
          <span>ShieldAI — Heuristic link &amp; media forensic indicators.</span>
        </div>
        <nav className="legal-footer-links" aria-label="Footer navigation">
          <button type="button" className="footer-link-btn" onClick={handleOpenConsole}>
            Console
          </button>
          <span aria-hidden="true">&middot;</span>
          <Link to="/privacy">Privacy</Link>
          <span aria-hidden="true">&middot;</span>
          <Link to="/terms">Terms</Link>
        </nav>
      </footer>
    </div>
  );
}
