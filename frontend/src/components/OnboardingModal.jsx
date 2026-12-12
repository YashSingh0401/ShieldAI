import { useEffect, useRef } from 'react';
import { Shield, X, Link as LinkIcon, FileImage, Film, Volume2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import './OnboardingModal.css';

const QUICK_LINKS = [
  { to: '/scan-link', label: 'Check link', desc: 'Inspect URLs for phishing patterns and lookalike domains', Icon: LinkIcon },
  { to: '/verify-image', label: 'Check image', desc: 'Compare error levels (ELA) and metadata headers', Icon: FileImage },
  { to: '/verify-video', label: 'Check video', desc: 'Sample timeline frames for compression shifts', Icon: Film },
  { to: '/audio-verify', label: 'Check audio', desc: 'Inspect prosody variation and acoustic signatures', Icon: Volume2 },
];

export default function OnboardingModal({ isOpen = false, onClose }) {
  const closeBtnRef = useRef(null);
  const openerRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return;
    openerRef.current = document.activeElement;
    closeBtnRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (onClose) onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (openerRef.current && typeof openerRef.current.focus === 'function') {
        openerRef.current.focus();
      }
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="onboarding-modal-overlay"
      onClick={() => onClose && onClose()}
      role="presentation"
    >
      <div
        className="onboarding-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="guide-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          ref={closeBtnRef}
          type="button"
          className="modal-close-btn"
          onClick={() => onClose && onClose()}
          aria-label="Close guide"
        >
          <X size={18} />
        </button>

        <div className="modal-header-section">
          <div className="guide-title-row">
            <Shield size={20} className="guide-title-icon" aria-hidden="true" />
            <h2 id="guide-modal-title" className="modal-step-title">
              How to use ShieldAI
            </h2>
          </div>
          <p className="modal-step-subtitle">
            Choose a tool, review what the scan found, and check the supporting evidence.
          </p>
        </div>

        <div className="guide-links-list">
          {QUICK_LINKS.map(({ to, label, desc, Icon }) => (
            <Link
              key={to}
              to={to}
              className="guide-link-row"
              onClick={() => onClose && onClose()}
            >
              <span className="guide-link-icon">
                <Icon size={16} aria-hidden="true" />
              </span>
              <span className="guide-link-text">
                <strong>{label}</strong>
                <span>{desc}</span>
              </span>
            </Link>
          ))}
        </div>

        <p className="guide-note">
          Results are heuristic indicators to support your review, not definitive proof of authenticity or tampering.
        </p>

        <div className="modal-footer-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onClose && onClose()}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
