export const OUTCOME_LABELS = {
  clean: 'No obvious risk indicators found',
  warning: 'Potential risk indicators found',
  high: 'High risk indicators found',
  unavailable: 'Analysis unavailable',
  error: 'Scan failed',
};

function validScore(val) {
  return typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : null;
}

/**
 * Maps any scanner API payload into one of the five standardized UI outcomes
 * without modifying backend thresholds or scores.
 */
export function resolveScanOutcome(scanType, result, error = null) {
  if (error) {
    return {
      key: 'error',
      tone: 'danger',
      title: OUTCOME_LABELS.error,
      score: null,
      subtitle: 'This is a request error, not a forensic verdict.',
      findings: [],
    };
  }

  if (!result || typeof result !== 'object') {
    return {
      key: 'unavailable',
      tone: 'unavailable',
      title: OUTCOME_LABELS.unavailable,
      score: null,
      subtitle: 'No valid analysis payload was returned.',
      findings: [],
    };
  }

  const riskLevelStr = String(result.risk_level || '').trim().toLowerCase();
  if (
    riskLevelStr === 'analysis unavailable' ||
    result.unavailable === true ||
    result.status === 'unavailable'
  ) {
    return {
      key: 'unavailable',
      tone: 'unavailable',
      title: OUTCOME_LABELS.unavailable,
      score: null,
      subtitle: 'Full media decoding could not run; review the findings below.',
      findings: extractFindings(scanType, result),
    };
  }

  const score = validScore(result.risk_score);
  const findings = extractFindings(scanType, result);

  if (scanType === 'url') {
    const levelClass = String(result.levelClass || '').toLowerCase();
    let key = 'clean';
    if (levelClass === 'phishing' || (score !== null && score >= 70 && levelClass !== 'safe' && levelClass !== 'suspicious')) {
      key = 'high';
    } else if (levelClass === 'suspicious' || (score !== null && score >= 30 && score < 70 && levelClass !== 'safe')) {
      key = 'warning';
    } else if (levelClass !== 'safe' && score === null && result.is_clean === false) {
      key = 'warning';
    }

    return {
      key,
      tone: key === 'high' ? 'danger' : key === 'warning' ? 'warning' : 'safe',
      title: OUTCOME_LABELS[key],
      score,
      subtitle: result.risk_level || '',
      findings,
    };
  }

  if (scanType === 'image') {
    let key = 'clean';
    if (result.is_clean === false) {
      key = score !== null && score >= 70 ? 'high' : 'warning';
    } else if (result.is_ai_generated === true || (score !== null && score >= 40)) {
      key = score !== null && score >= 70 ? 'high' : 'warning';
    } else if (typeof result.is_clean !== 'boolean' && score === null) {
      return {
        key: 'unavailable',
        tone: 'unavailable',
        title: OUTCOME_LABELS.unavailable,
        score: null,
        subtitle: 'Scan completed without a recognized verdict.',
        findings,
      };
    }

    return {
      key,
      tone: key === 'high' ? 'danger' : key === 'warning' ? 'warning' : 'safe',
      title: OUTCOME_LABELS[key],
      score,
      subtitle: result.risk_level || '',
      findings,
    };
  }

  if (scanType === 'video') {
    let key = 'clean';
    if (result.is_clean === false || (score !== null && score >= 40)) {
      key = score !== null && score >= 70 ? 'high' : 'warning';
    } else if (typeof result.is_clean !== 'boolean' && score === null) {
      return {
        key: 'unavailable',
        tone: 'unavailable',
        title: OUTCOME_LABELS.unavailable,
        score: null,
        subtitle: 'Scan completed without a recognized verdict.',
        findings,
      };
    }

    return {
      key,
      tone: key === 'high' ? 'danger' : key === 'warning' ? 'warning' : 'safe',
      title: OUTCOME_LABELS[key],
      score,
      subtitle: result.risk_level || '',
      findings,
    };
  }

  if (scanType === 'audio') {
    let key = 'clean';
    if (result.is_clean === false || (score !== null && score >= 50)) {
      key = score !== null && score >= 75 ? 'high' : 'warning';
    } else if (typeof result.is_clean !== 'boolean' && score === null) {
      return {
        key: 'unavailable',
        tone: 'unavailable',
        title: OUTCOME_LABELS.unavailable,
        score: null,
        subtitle: 'Scan completed without a recognized verdict.',
        findings,
      };
    }

    return {
      key,
      tone: key === 'high' ? 'danger' : key === 'warning' ? 'warning' : 'safe',
      title: OUTCOME_LABELS[key],
      score,
      subtitle: result.risk_level || '',
      findings,
    };
  }

  return {
    key: 'unavailable',
    tone: 'unavailable',
    title: OUTCOME_LABELS.unavailable,
    score: null,
    subtitle: '',
    findings,
  };
}

function dedupeStrings(items) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const text = String(item || '').trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
  }
  return out;
}

export function extractFindings(scanType, result) {
  if (!result || typeof result !== 'object') return [];

  if (scanType === 'url') {
    const items = [];
    if (Array.isArray(result.flags)) {
      for (const f of result.flags) {
        if (f && typeof f === 'object' && f.text) items.push(f.text);
        else if (typeof f === 'string') items.push(f);
      }
    }
    if (result.semantic_phish && Array.isArray(result.semantic_phish.phish_signals)) {
      for (const s of result.semantic_phish.phish_signals) {
        if (s && !String(s).includes('No semantic')) items.push(s);
      }
    }
    return dedupeStrings(items);
  }

  if (scanType === 'image') {
    const items = [
      ...(Array.isArray(result.anomalies) ? result.anomalies : []),
      ...(Array.isArray(result.ai_indicators) ? result.ai_indicators : []),
      ...(Array.isArray(result.prnu?.prnu_signals) ? result.prnu.prnu_signals : []),
      ...(Array.isArray(result.c2pa?.validation_details) ? result.c2pa.validation_details : []),
    ];
    return dedupeStrings(items);
  }

  if (scanType === 'video') {
    const items = [
      ...(Array.isArray(result.anomalies) ? result.anomalies : []),
      ...(Array.isArray(result.temporal_coherence?.temporal_signals)
        ? result.temporal_coherence.temporal_signals
        : []),
      ...(Array.isArray(result.c2pa?.validation_details) ? result.c2pa.validation_details : []),
    ];
    return dedupeStrings(items);
  }

  if (scanType === 'audio') {
    const items = [
      ...(Array.isArray(result.compression_warnings) ? result.compression_warnings : []),
      ...(Array.isArray(result.anomalies) ? result.anomalies : []),
      ...(Array.isArray(result.vocoder_signals) ? result.vocoder_signals : []),
    ];
    return dedupeStrings(items);
  }

  return [];
}
