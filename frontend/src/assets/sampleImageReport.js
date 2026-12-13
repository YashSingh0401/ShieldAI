import sampleOriginal from './sample_splice_original.jpg';
import sampleEla from './sample_splice_ela.jpg';

export const SAMPLE_IMAGE_REPORT = {
  is_sample: true,
  is_clean: false,
  filename: 'sample_splice_demo.jpg',
  has_exif: false,
  risk_score: 45,
  risk_level: 'Potential Tampering Indicators',
  original: sampleOriginal,
  ela: sampleEla,
  anomalies: [
    'Non-uniform compression thresholds (high ELA density zones detected in localized splice region).',
    'Regional texture/noise discrepancy (5.5x variance across textured zones) — consistent with multi-source compositing.',
  ],
  ela_hotspots: [
    { x: 0.2489, y: 0.2133, w: 0.0711, h: 0.1067, ratio: 5.51, kind: 'noise_mismatch' },
    { x: 0.32, y: 0.2133, w: 0.0711, h: 0.1067, ratio: 5.51, kind: 'noise_mismatch' },
    { x: 0.3911, y: 0.2133, w: 0.0711, h: 0.1067, ratio: 5.51, kind: 'noise_mismatch' },
  ],
  is_ai_generated: false,
  ai_probability: 18,
  ai_indicators: [],
  metadata: {
    'Camera Model': 'None (synthetic calibration sample)',
    'Creator Software': 'None',
    'Dimensions': '900 × 600',
    'Source': 'Local bundled demo asset (no network request)',
  },
};
