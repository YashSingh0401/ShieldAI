import { CheckCircle, AlertTriangle, ShieldAlert, Info } from 'lucide-react';
import RiskScoreMeter from '../RiskScoreMeter';

function OutcomeIcon({ outcomeKey }) {
  if (outcomeKey === 'clean') return <CheckCircle size={22} className="outcome-icon" aria-hidden="true" />;
  if (outcomeKey === 'warning' || outcomeKey === 'unavailable') {
    return <AlertTriangle size={22} className="outcome-icon" aria-hidden="true" />;
  }
  return <ShieldAlert size={22} className="outcome-icon" aria-hidden="true" />;
}

/**
 * Standardized Section 1 (Outcome) + Section 2 (What the scan found)
 * used by every ShieldAI scanner.
 */
export default function ResultSummary({
  outcome,
  target = '',
  isSample = false,
  sampleLabel = 'Local demo · Sample report (no API call)',
  extraBadges = null,
}) {
  if (!outcome) return null;

  const isUnavailable = outcome.key === 'unavailable';

  return (
    <div className="scanner-report-sections">
      {/* 1. Outcome */}
      <section className={`glass-card outcome-card tone-${outcome.tone}`} aria-label="Scan outcome">
        {isSample && (
          <div className="sample-banner" role="note">
            <Info size={14} aria-hidden="true" />
            <span>{sampleLabel}</span>
          </div>
        )}

        <div className="outcome-layout">
          <div className="outcome-main">
            <div className="outcome-header">
              <OutcomeIcon outcomeKey={outcome.key} />
              <div>
                <h2 className="outcome-title">{outcome.title}</h2>
                {target && <p className="outcome-target">{target}</p>}
              </div>
            </div>

            {outcome.subtitle && (
              <p className="outcome-subtitle">{outcome.subtitle}</p>
            )}

            {extraBadges && <div className="outcome-extra-badges">{extraBadges}</div>}

            <p className="heuristic-disclaimer">
              <Info size={14} aria-hidden="true" />
              <span>
                Scores are heuristic indicators for review, not proof or calibrated probabilities.
              </span>
            </p>
          </div>

          <div className="outcome-meter-col">
            <RiskScoreMeter
              score={outcome.score}
              unavailable={isUnavailable}
              size={100}
              strokeWidth={8}
              label={isUnavailable ? 'Score omitted' : 'Indicator score'}
              breakdown={outcome.findings}
            />
          </div>
        </div>
      </section>

      {/* 2. What the scan found */}
      <section className="glass-card findings-card" aria-labelledby="findings-heading">
        <h3 id="findings-heading" className="section-card-title">
          What the scan found
        </h3>
        {outcome.findings && outcome.findings.length > 0 ? (
          <ul className="findings-list">
            {outcome.findings.map((finding, idx) => (
              <li key={idx}>{finding}</li>
            ))}
          </ul>
        ) : (
          <p className="findings-empty">
            {isUnavailable
              ? 'No full-content findings could be extracted for this file.'
              : 'No risk indicators were flagged by these heuristic checks.'}
          </p>
        )}
      </section>
    </div>
  );
}
