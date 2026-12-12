const KNOWN_SAFE = new Set(['success', 'safe', 'low', 'clean']);
const KNOWN_WARNING = new Set(['warning', 'suspicious', 'medium']);
const KNOWN_DANGER = new Set(['danger', 'flagged', 'high', 'phishing']);
const KNOWN_UNAVAILABLE = new Set(['unavailable', 'analysis unavailable', 'inconclusive']);
const KNOWN_ERROR = new Set(['error', 'failed']);

/**
 * Classifies a history row without ever coercing unavailable or unrecognized
 * statuses to "safe".
 */
export function classifyHistoryRecord(record) {
  const rawStatus = record?.status;
  const statusNorm = typeof rawStatus === 'string' ? rawStatus.trim().toLowerCase() : '';
  const score =
    typeof record?.risk_score === 'number' && Number.isFinite(record.risk_score)
      ? Math.round(record.risk_score)
      : null;

  if (KNOWN_UNAVAILABLE.has(statusNorm)) {
    return {
      key: 'unavailable',
      label: 'Analysis unavailable',
      shortLabel: 'Unavailable',
      isFlagged: false,
      isClean: false,
      score: null,
    };
  }

  if (KNOWN_ERROR.has(statusNorm)) {
    return {
      key: 'error',
      label: 'Scan failed',
      shortLabel: 'Failed',
      isFlagged: false,
      isClean: false,
      score: null,
    };
  }

  if (KNOWN_WARNING.has(statusNorm)) {
    return {
      key: 'warning',
      label: 'Potential risk',
      shortLabel: 'Warning',
      isFlagged: true,
      isClean: false,
      score,
    };
  }

  if (KNOWN_DANGER.has(statusNorm)) {
    if (score !== null && score < 70) {
      return {
        key: 'warning',
        label: 'Potential risk',
        shortLabel: 'Warning',
        isFlagged: true,
        isClean: false,
        score,
      };
    }
    return {
      key: 'danger',
      label: 'High risk',
      shortLabel: 'Flagged',
      isFlagged: true,
      isClean: false,
      score,
    };
  }

  if (KNOWN_SAFE.has(statusNorm)) {
    if (score !== null && score >= 70) {
      return {
        key: 'danger',
        label: 'High risk',
        shortLabel: 'Flagged',
        isFlagged: true,
        isClean: false,
        score,
      };
    }
    if (score !== null && score >= 40) {
      return {
        key: 'warning',
        label: 'Potential risk',
        shortLabel: 'Warning',
        isFlagged: true,
        isClean: false,
        score,
      };
    }
    return {
      key: 'safe',
      label: 'Low risk',
      shortLabel: 'Low risk',
      isFlagged: false,
      isClean: true,
      score,
    };
  }

  return {
    key: 'unknown',
    label: 'Unknown status',
    shortLabel: 'Unknown',
    isFlagged: false,
    isClean: false,
    score: null,
  };
}
