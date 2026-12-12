import { useId, useState, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import './RiskScoreMeter.css';

export default function RiskScoreMeter({
  score = null,
  size = 104,
  strokeWidth = 9,
  label = 'Indicator score',
  breakdown = [],
  unavailable = false,
}) {
  const [showBreakdown, setShowBreakdown] = useState(false);
  const panelId = useId();

  useEffect(() => {
    if (!showBreakdown) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        setShowBreakdown(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showBreakdown]);

  const hasNumericScore =
    !unavailable && typeof score === 'number' && Number.isFinite(score);
  const clampedScore = hasNumericScore
    ? Math.min(100, Math.max(0, Math.round(score)))
    : 0;

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = hasNumericScore
    ? circumference - (clampedScore / 100) * circumference
    : circumference;

  let strokeColor = 'var(--text-muted)';
  let statusText = 'Unavailable';

  if (hasNumericScore) {
    if (clampedScore >= 70) {
      strokeColor = 'var(--danger, #ef4444)';
      statusText = 'High';
    } else if (clampedScore >= 35) {
      strokeColor = 'var(--warning, #f59e0b)';
      statusText = 'Elevated';
    } else {
      strokeColor = 'var(--success, #10b981)';
      statusText = 'Low';
    }
  }

  const factors = Array.isArray(breakdown) ? breakdown.filter(Boolean) : [];

  return (
    <div className="risk-score-meter-wrapper">
      <div className="meter-circle-container" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="meter-svg" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            strokeWidth={strokeWidth}
            className="meter-track"
          />
          {hasNumericScore && (
            <circle
              cx={size / 2}
              cy={size / 2}
              r={radius}
              strokeWidth={strokeWidth}
              stroke={strokeColor}
              style={{
                strokeDasharray: circumference,
                strokeDashoffset,
              }}
              className="meter-fill"
            />
          )}
        </svg>

        <div className="meter-content">
          <span className="meter-number" style={{ color: strokeColor }}>
            {hasNumericScore ? (
              <>
                {clampedScore}
                <span className="meter-percent">/100</span>
              </>
            ) : (
              '—'
            )}
          </span>
          <span className="meter-status">{statusText}</span>
        </div>
      </div>

      {label && <span className="meter-label">{label}</span>}

      {factors.length > 0 && (
        <div className="meter-breakdown-control">
          <button
            type="button"
            className="meter-breakdown-toggle"
            aria-expanded={showBreakdown}
            aria-controls={panelId}
            onClick={() => setShowBreakdown((v) => !v)}
          >
            <span>Score factors ({factors.length})</span>
            <ChevronDown
              size={14}
              className={showBreakdown ? 'chevron-rotated' : ''}
              aria-hidden="true"
            />
          </button>

          {showBreakdown && (
            <div id={panelId} className="score-breakdown-panel">
              <p className="tooltip-sub">
                Heuristic indicator factors (not proof or calibrated probability):
              </p>
              <ul className="breakdown-list">
                {factors.map((item, idx) => (
                  <li key={idx} className="breakdown-item">
                    <span className="factor-dot" style={{ background: strokeColor }} aria-hidden="true" />
                    <span className="factor-name">{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
