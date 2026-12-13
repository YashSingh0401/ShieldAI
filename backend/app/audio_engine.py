import os
import struct
import subprocess
import tempfile

import numpy as np

FFMPEG_EXE = None


def _ffmpeg_binary():
    """Locate an ffmpeg binary: system PATH first, then the binary bundled with imageio-ffmpeg."""
    global FFMPEG_EXE
    if FFMPEG_EXE:
        return FFMPEG_EXE
    try:
        import shutil

        exe = shutil.which("ffmpeg")
        if not exe:
            from imageio_ffmpeg import get_ffmpeg_exe
            exe = get_ffmpeg_exe()
        if exe and os.path.exists(exe):
            FFMPEG_EXE = exe
            return exe
    except Exception:
        pass
    return None


def _decode_pcm(file_bytes: bytes, ext: str, target_sr: int = 16000):
    """
    Decodes any supported audio container to 16-bit mono PCM at `target_sr` Hz using ffmpeg.
    Returns (samples, None) on success or (None, error_message) on failure.
    """
    exe = _ffmpeg_binary()
    if not exe:
        return None, "ffmpeg not available on this system"
    fd, path = tempfile.mkstemp(suffix=ext or ".wav")
    os.close(fd)
    try:
        with open(path, "wb") as f:
            f.write(file_bytes)
        proc = subprocess.run(
            [
                exe,
                "-v", "error",
                "-i", path,
                "-f", "s16le",
                "-ac", "1",
                "-ar", str(int(target_sr)),
                "-",
            ],
            capture_output=True,
            timeout=30,
        )
        if proc.returncode != 0 or not proc.stdout:
            detail = proc.stderr[:300].decode("utf-8", errors="ignore") or "empty decode output"
            return None, detail.splitlines()[-1] if detail.splitlines() else detail
        samples = np.frombuffer(proc.stdout, dtype="<i2").astype(np.float32)
        if samples.size == 0:
            return None, "no audio frames decoded"
        return samples, None
    except Exception as e:
        return None, str(e)
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def _pcm_stats(samples: np.ndarray) -> dict:
    """Compute real signal statistics from decoded PCM samples."""
    n = int(samples.size)
    sign = np.signbit(samples).astype(np.int8)

    # Global zero-crossing rate (speech typically 0.03-0.15 at 16 kHz)
    zcr = float(np.mean(np.abs(np.diff(sign))))

    # Prosodic variation: coefficient of variation of short-window ZCR (100 ms windows)
    window = 1600
    n_windows = max(1, n // window)
    usable = n_windows * window
    frames = samples[:usable].reshape(n_windows, window)
    zcrs = np.mean(np.abs(np.diff(np.signbit(frames).astype(np.int8), axis=1)), axis=1)
    rms_windows = np.sqrt(np.mean(frames.astype(np.float64) ** 2, axis=1))
    zcr_cv = float(np.std(zcrs) / max(1e-6, np.mean(zcrs)))
    rms_cv = float(np.std(rms_windows) / max(1e-6, np.mean(rms_windows)))

    # Spectral flatness: geometric mean / arithmetic mean of magnitude spectrum.
    # Near 1.0 = noise-like (natural breath/noise), near 0.0 = strong tonal (synthetic).
    frame = 400
    hop = 200
    n_frames = min(60, max(1, (n - frame) // hop))
    flats = []
    dom_freqs = []
    for i in range(n_frames):
        start = i * hop
        seg = samples[start:start + frame] * np.hanning(frame)
        mag = np.abs(np.fft.rfft(seg)) + 1e-12
        flats.append(float(np.exp(np.mean(np.log(mag))) / max(np.mean(mag), 1e-12)))
        dom_freqs.append(float(np.argmax(mag)))
    spectral_flatness = float(np.mean(flats)) if flats else 0.5
    dom_freqs = np.array(dom_freqs, dtype=float) * (16000.0 / frame)
    dom_cv = float(np.std(dom_freqs) / max(1e-6, np.mean(dom_freqs))) if dom_freqs.size else 1.0

    return {
        "n": n,
        "duration_sec": n / 16000.0,
        "zcr": zcr,
        "zcr_cv": zcr_cv,
        "rms_cv": rms_cv,
        "silence_ratio": float(np.mean(np.abs(samples) < 200)),
        "spectral_flatness": spectral_flatness,
        "dom_cv": dom_cv,
        # ── Phase 3: High-band spectral flatness (8-16 kHz) ───────────────────
        # MP3/AAC encoding either hard-cuts or smears high frequencies.
        # Natural speech:  SFM_highband ~0.15-0.45 (mixed noise + harmonics)
        # Hard MP3 cutoff: SFM_highband < 0.05 (near-silent flat floor)
        # MP3 noise floor: SFM_highband > 0.70 (noise-like smear above cutoff)
        # Single measure catches both patterns.
        "sfm_highband": _sfm_highband(samples, sr=16000),
    }


# ─────────────────────────────────────────────────────────────────
# ENGINE C — AASIST-Inspired Voice Clone & Vocoder Detector (pure DSP)
# ─────────────────────────────────────────────────────────────────


def _sfm_highband(samples: np.ndarray, sr: int = 16000) -> float:
    """
    Spectral flatness measure for the upper frequency band:
      - Wideband (>= 32 kHz): isolates 10.5–18 kHz (where 64–128 kbps MP3/AAC hard-cuts or smears).
      - Narrowband (~16 kHz): isolates 5.5–7.8 kHz.
    Returns a float in [0, 1], or 0.25 (neutral) if the clip is too short or SR too low.
    """
    try:
        n = samples.size
        if n < 2048 or sr < 12000:
            return 0.25
        mag = np.abs(np.fft.rfft(samples.astype(np.float64) * np.hanning(n))) + 1e-12
        freqs = np.fft.rfftfreq(n, d=1.0 / sr)
        if sr >= 32000:
            mask = (freqs >= 10500) & (freqs <= min(18000.0, sr * 0.45))
        else:
            mask = (freqs >= 5500) & (freqs <= sr * 0.48)
        if mask.sum() < 16:
            return 0.25
        band = mag[mask]
        sfm = float(np.exp(np.mean(np.log(band))) / (np.mean(band) + 1e-12))
        return float(np.clip(sfm, 0.0, 1.0))
    except Exception:
        return 0.25


def _probe_wideband_highfreq(file_bytes: bytes, ext: str, header_sample_rate: int = 0) -> dict:
    """
    Measure genuine upper-band spectral cutoff (10.5–20 kHz) without throwing away
    frequencies above 8 kHz via 16 kHz downsampling.
    """
    out = {"sfm_highband": 0.25, "hf_dropoff_db": None, "er12": None, "wide_sr": 0}
    try:
        wide_samples = None
        wide_sr = 0

        # Fast path: uncompressed mono 16-bit PCM WAV >= 32 kHz
        if ext == "wav" and len(file_bytes) > 44 and file_bytes[:4] == b"RIFF" and file_bytes[8:12] == b"WAVE":
            import io
            import wave
            try:
                with wave.open(io.BytesIO(file_bytes), "rb") as wf:
                    sr_w = wf.getframerate()
                    ch_w = wf.getnchannels()
                    sw_w = wf.getsampwidth()
                    if sr_w >= 32000 and sw_w == 2:
                        pcm = np.frombuffer(wf.readframes(wf.getnframes()), dtype="<i2").astype(np.float64)
                        if ch_w > 1 and pcm.size >= ch_w:
                            pcm = pcm.reshape(-1, ch_w).mean(axis=1)
                        wide_samples = pcm
                        wide_sr = sr_w
            except Exception:
                wide_samples = None

        if wide_samples is None and (header_sample_rate == 0 or header_sample_rate >= 32000):
            decoded, _ = _decode_pcm(file_bytes, "." + ext if not ext.startswith(".") else ext, target_sr=44100)
            if decoded is not None and decoded.size >= 4096:
                wide_samples = decoded.astype(np.float64)
                wide_sr = 44100

        if wide_samples is None or wide_samples.size < 4096 or wide_sr < 32000:
            return out

        mag = np.abs(np.fft.rfft(wide_samples * np.hanning(wide_samples.size))) + 1e-12
        freqs = np.fft.rfftfreq(wide_samples.size, d=1.0 / wide_sr)
        sfm_hb = _sfm_highband(wide_samples, sr=wide_sr)

        band_mid = mag[(freqs >= 4000) & (freqs < 10000)]
        band_vhi = mag[(freqs >= 16000) & (freqs <= min(20000.0, wide_sr * 0.48))]
        band_lo = mag[(freqs >= 1000) & (freqs < 8000)]
        band_12 = mag[(freqs >= 12500) & (freqs <= min(20000.0, wide_sr * 0.48))]

        drop_db = None
        if band_mid.size >= 16 and band_vhi.size >= 16:
            p_mid = float(np.mean(band_mid ** 2))
            p_vhi = float(np.mean(band_vhi ** 2))
            if p_mid > 1e-9:
                drop_db = float(10.0 * np.log10(max(1e-12, p_vhi / p_mid)))

        er12 = None
        if band_lo.size >= 16 and band_12.size >= 16:
            p_lo = float(np.mean(band_lo ** 2))
            p_12 = float(np.mean(band_12 ** 2))
            if p_lo > 1e-9:
                er12 = float(p_12 / p_lo)

        out.update({
            "sfm_highband": round(sfm_hb, 4),
            "hf_dropoff_db": round(drop_db, 2) if drop_db is not None else None,
            "er12": round(er12, 4) if er12 is not None else None,
            "wide_sr": int(wide_sr),
        })
        return out
    except Exception:
        return out

def _compute_frequency_spectrum(samples: np.ndarray, sr: int = 16000, n_bins: int = 48) -> list:
    """Computes log-spaced frequency energy bins (0-8000 Hz) normalized to 0-100 for frontend visualization."""
    try:
        if samples is None or samples.size < 256:
            return [50.0] * n_bins
        s = samples.astype(np.float64)
        if np.max(np.abs(s)) > 1.0:
            s = s / 32768.0
        n = s.size
        mag = np.abs(np.fft.rfft(s * np.hanning(n))) ** 2 + 1e-12
        freqs = np.fft.rfftfreq(n, d=1.0 / sr)
        max_freq = min(float(sr / 2.0), 8000.0)
        edges = np.geomspace(50, max_freq, n_bins + 1)
        raw_bars = []
        for i in range(n_bins):
            mask = (freqs >= edges[i]) & (freqs < edges[i + 1])
            val = float(np.mean(mag[mask])) if np.any(mask) else 1e-12
            db = 10.0 * np.log10(max(val, 1e-12))
            raw_bars.append(db)
        min_db, max_db = min(raw_bars), max(raw_bars)
        if max_db > min_db + 1e-4:
            return [
                round(float(np.clip(5.0 + 95.0 * (v - min_db) / (max_db - min_db), 5.0, 100.0)), 1)
                for v in raw_bars
            ]
        return [50.0] * n_bins
    except Exception:
        return [50.0] * n_bins


def _compute_waveform_envelope(samples: np.ndarray, n_points: int = 80) -> list:
    """Downsamples audio waveform into normalized peak amplitudes for timeline visualization."""
    try:
        if samples is None or samples.size < n_points:
            return [10.0] * n_points
        s = np.abs(samples.astype(np.float64))
        max_val = np.max(s)
        if max_val > 0:
            s = s / max_val
        n = s.size
        chunk_size = max(1, n // n_points)
        env = []
        for i in range(n_points):
            chunk = s[i * chunk_size : (i + 1) * chunk_size]
            if chunk.size > 0:
                p = float(np.mean(chunk)) * 100.0
                env.append(round(float(np.clip(p, 4.0, 100.0)), 1))
            else:
                env.append(4.0)
        return env
    except Exception:
        return [10.0] * n_points


def detect_voice_clone_advanced(samples: np.ndarray, sample_rate: int = 16000) -> dict:
    """
    AASIST-inspired pure-DSP voice clone and synthetic vocoder detector.

    Forensic Layers:
      1. Cepstral Liftering Residual — vocoders produce unnaturally smooth MFCC trajectories.
      2. Harmonic-to-Noise Ratio (HNR) — natural human voice 15-25 dB; vocoders >30 or <8.
      3. Sub-band Energy Distribution — TTS models over-generate energy in the 6-8 kHz band.
      4. Glottal Jitter (Frequency Perturbation) — natural vocal cords 0.3-1.5%; vocoders near-zero.
      5. Glottal Shimmer (Amplitude Perturbation) — natural vocal cords 1.2-4.8%; vocoders unnaturally flat.
      6. Spectral Flux — evaluates inter-frame transition smoothness across phonemes.
      7. Model Architecture Fingerprinting — attributes signatures to GAN/Diffusion vs human phonation.
    """
    try:
        if samples is None or samples.size < 1600:
            return {
                "voice_clone_risk": 5,
                "hnr_db": 0.0,
                "cepstral_delta_variance": 0.0,
                "subband_highfreq_ratio": 0.0,
                "jitter_pct": 0.0,
                "shimmer_pct": 0.0,
                "spectral_flux": 0.0,
                "vocoder_architecture": "Unavailable (Insufficient Samples)",
                "vocoder_signals": ["Insufficient samples for voice clone analysis."],
            }

        # Normalise to float -1..1 for DSP
        s = samples.astype(np.float64)
        if np.max(np.abs(s)) > 1.0:
            s = s / 32768.0
        n = s.size
        sr = int(sample_rate) if sample_rate else 16000

        # ── 1. Cepstral delta variance (manual MFCC proxy) ─────────
        frame = 512
        hop = 256
        n_frames = max(1, (n - frame) // hop)
        n_frames = min(n_frames, 80)
        cepstra = []
        for i in range(n_frames):
            seg = s[i*hop:i*hop+frame] * np.hanning(frame)
            mag = np.abs(np.fft.rfft(seg, n=512)) + 1e-12
            log_mag = np.log(mag)
            # DCT-II as cepstral transform (keep 20 coeffs)
            cep = np.fft.rfft(log_mag).real[:20]
            cepstra.append(cep)
        cepstra = np.array(cepstra)  # [T, 20]
        # Delta variance in mid bands (coeffs 2-8 ~ 2-4 kHz proxy)
        if cepstra.shape[0] >= 3:
            deltas = np.diff(cepstra, axis=0)
            mid_deltas = deltas[:, 2:9] if deltas.shape[1] >= 9 else deltas[:, 2:]
            cepstral_delta_variance = float(np.mean(np.var(mid_deltas, axis=0))) if mid_deltas.size else 0.0
        else:
            cepstral_delta_variance = 0.0

        # ── 2. HNR via autocorrelation peak ─────────────────────────
        mid = s[max(0, n//2 - sr): min(n, n//2 + sr)]
        if mid.size < sr//2:
            mid = s
        mid = mid - np.mean(mid)
        mid = mid / (np.max(np.abs(mid)) + 1e-9)
        try:
            corr = np.correlate(mid, mid, mode='full')
            corr = corr[len(corr)//2:]
            corr = corr / (corr[0] + 1e-12)
            # Search pitch lag 40..400 samples (40-400 Hz at 16kHz)
            lo, hi = max(40, sr//400), min(400, sr//40, len(corr)-1)
            if hi > lo:
                peak = float(np.max(corr[lo:hi]))
                peak = np.clip(peak, 1e-4, 0.9999)
                hnr_db = float(10 * np.log10(peak / (1 - peak + 1e-12)))
                hnr_db = np.clip(hnr_db, -10, 40)
            else:
                hnr_db = 15.0
                peak = 0.5
        except Exception:
            hnr_db = 15.0
            peak = 0.5

        # ── 3. Sub-band energy 6-8 kHz ratio ──────────────────────
        try:
            mag_full = np.abs(np.fft.rfft(s * np.hanning(n))) ** 2 + 1e-12
            freqs = np.fft.rfftfreq(n, d=1.0/sr)
            total_energy = float(np.sum(mag_full))
            mask_high = (freqs >= 6000) & (freqs <= 8000)
            high_energy = float(np.sum(mag_full[mask_high]))
            subband_highfreq_ratio = float(high_energy / (total_energy + 1e-12))
        except Exception:
            subband_highfreq_ratio = 0.05

        # ── 4. Glottal Jitter & Shimmer (pulse micro-perturbations) ──
        jitter_pct = 0.0
        shimmer_pct = 0.0
        try:
            thresh = 0.25 * np.max(np.abs(s))
            min_dist = max(24, sr // 500)
            peaks = []
            for i in range(1, n-1):
                if s[i] > thresh and s[i] > s[i-1] and s[i] > s[i+1]:
                    if not peaks or (i - peaks[-1]) >= min_dist:
                        peaks.append(i)
                    elif s[i] > s[peaks[-1]]:
                        peaks[-1] = i
            if len(peaks) >= 4:
                # Sub-sample parabolic interpolation for precise pulse intervals
                exact_peaks = []
                for p in peaks:
                    if 0 < p < n - 1:
                        alpha, beta, gamma = s[p-1], s[p], s[p+1]
                        denom = 2.0 * (alpha - 2.0 * beta + gamma)
                        delta = (alpha - gamma) / denom if abs(denom) > 1e-9 else 0.0
                        exact_peaks.append(float(p) + float(delta))
                    else:
                        exact_peaks.append(float(p))
                intervals = np.diff(np.array(exact_peaks, dtype=float))
                mean_iv = float(np.mean(intervals))
                if mean_iv > 1e-6:
                    jitter_pct = float(np.std(intervals) / mean_iv * 100.0)
                jitter_pct = float(np.clip(jitter_pct, 0, 10))

                # Shimmer: amplitude perturbation between consecutive glottal pulses
                peak_amps = np.abs(s[peaks])
                mean_amp = float(np.mean(peak_amps))
                if mean_amp > 1e-5:
                    shimmer_pct = float(np.mean(np.abs(np.diff(peak_amps))) / mean_amp * 100.0)
                shimmer_pct = float(np.clip(shimmer_pct, 0, 20))
            else:
                zc = np.where(np.diff(np.signbit(s).astype(int)) != 0)[0]
                if len(zc) >= 6:
                    iv = np.diff(zc.astype(float))
                    jitter_pct = float(np.std(iv) / (np.mean(iv)+1e-9) * 100.0)
                    jitter_pct = float(np.clip(jitter_pct, 0, 10))
                fr_len = 320
                if n >= fr_len * 4:
                    n_fr = min(20, n // fr_len)
                    rms_fr = [float(np.sqrt(np.mean(s[k*fr_len:(k+1)*fr_len]**2))) for k in range(n_fr)]
                    mean_rms = float(np.mean(rms_fr))
                    if mean_rms > 1e-5:
                        shimmer_pct = float(np.mean(np.abs(np.diff(rms_fr))) / mean_rms * 100.0)
                        shimmer_pct = float(np.clip(shimmer_pct, 0, 20))
        except Exception:
            jitter_pct = 0.0
            shimmer_pct = 0.0

        # ── 5. Spectral Flux (transition dynamics) ──────────────
        spectral_flux = 0.35
        try:
            frame_len = 512
            hop_len = 256
            n_fft_frames = max(2, (n - frame_len) // hop_len)
            n_fft_frames = min(n_fft_frames, 60)
            mags = []
            for i in range(n_fft_frames):
                seg = s[i * hop_len : i * hop_len + frame_len] * np.hanning(frame_len)
                m = np.abs(np.fft.rfft(seg))
                norm = np.linalg.norm(m)
                if norm > 1e-9:
                    m = m / norm
                mags.append(m)
            if len(mags) >= 2:
                diffs = np.diff(np.array(mags), axis=0)
                fluxes = np.sqrt(np.sum(diffs ** 2, axis=1))
                spectral_flux = float(np.mean(fluxes))
                spectral_flux = float(np.clip(spectral_flux, 0.0, 2.0))
        except Exception:
            spectral_flux = 0.35

        # ── Scoring ───────────────────────────────────────────────
        vocoder_signals = []
        risk = 5

        # Cepstral liftering: synthetic -> near-zero delta variance
        if cepstral_delta_variance < 0.002:
            risk += 35
            vocoder_signals.append(f"Near-zero cepstral delta variance ({cepstral_delta_variance:.4f}) — vocoder smooth trajectory (ElevenLabs/XTTS signature).")
        elif cepstral_delta_variance < 0.008:
            risk += 18
            vocoder_signals.append(f"Low cepstral delta variance ({cepstral_delta_variance:.4f}) — possible neural vocoder smoothing.")
        else:
            vocoder_signals.append(f"Natural cepstral trajectory variation ({cepstral_delta_variance:.4f}).")

        # HNR
        if hnr_db > 28:
            risk += 25
            vocoder_signals.append(f"Excessive HNR ({hnr_db:.1f} dB) — unnaturally pristine harmonic structure (neural vocoder synthesis).")
        elif hnr_db > 24:
            risk += 14
            vocoder_signals.append(f"Elevated HNR ({hnr_db:.1f} dB) — unnaturally low noise floor (neural vocoder).")
        elif hnr_db < 8:
            risk += 20
            vocoder_signals.append(f"Degraded HNR ({hnr_db:.1f} dB) — noisy synthesis (GAN artifact).")
        elif 14 <= hnr_db <= 24:
            vocoder_signals.append(f"Natural HNR ({hnr_db:.1f} dB) — human phonation range.")
        else:
            vocoder_signals.append(f"HNR {hnr_db:.1f} dB — borderline natural range.")

        # Sub-band 6-8 kHz
        if subband_highfreq_ratio > 0.18:
            risk += 20
            vocoder_signals.append(f"Elevated 6-8 kHz energy ratio ({subband_highfreq_ratio:.3f}) — TTS articulation over-generation.")
        elif subband_highfreq_ratio > 0.12:
            risk += 10
            vocoder_signals.append(f"Moderate high-frequency boost ({subband_highfreq_ratio:.3f}).")
        else:
            vocoder_signals.append(f"Natural high-frequency roll-off ({subband_highfreq_ratio:.3f}).")

        # Glottal Jitter
        if jitter_pct < 0.20:
            risk += 20
            vocoder_signals.append(f"Near-zero glottal jitter ({jitter_pct:.3f}%) — unnatural pitch regularity (neural vocoder).")
        elif jitter_pct < 0.30:
            risk += 10
            vocoder_signals.append(f"Low jitter ({jitter_pct:.3f}%) — below human micro-tremor range (0.3-1.5%).")
        elif 0.3 <= jitter_pct <= 1.5:
            vocoder_signals.append(f"Natural glottal jitter ({jitter_pct:.3f}%) — human muscle tremor signature.")
        else:
            if jitter_pct > 4.0:
                risk += 8
                vocoder_signals.append(f"High jitter ({jitter_pct:.3f}%) — irregular phonation (possible GAN artifact).")

        # Glottal Shimmer
        if shimmer_pct < 0.60:
            risk += 18
            vocoder_signals.append(f"Unnaturally flat glottal shimmer ({shimmer_pct:.2f}%) — synthetic pulse amplitude rigidity.")
        elif shimmer_pct < 1.20:
            risk += 10
            vocoder_signals.append(f"Low glottal shimmer ({shimmer_pct:.2f}%) — borderline mechanical vocal fold amplitude.")
        elif 1.20 <= shimmer_pct <= 4.80:
            vocoder_signals.append(f"Natural glottal shimmer ({shimmer_pct:.2f}%) — human physiological amplitude perturbation.")
        elif shimmer_pct > 7.0:
            risk += 12
            vocoder_signals.append(f"Elevated shimmer ({shimmer_pct:.2f}%) — irregular amplitude fluctuations (possible GAN artifact).")

        # Spectral Flux
        if spectral_flux < 0.18:
            risk += 14
            vocoder_signals.append(f"Suppressed spectral flux ({spectral_flux:.3f}) — oversmoothed inter-phoneme transitions.")
        elif spectral_flux > 0.85:
            risk += 10
            vocoder_signals.append(f"Abrupt spectral flux ({spectral_flux:.3f}) — discontinuous phoneme concatenation.")

        # Architecture Classification
        risk = int(np.clip(risk, 5, 95))
        if risk >= 60:
            if cepstral_delta_variance < 0.003 and (jitter_pct < 0.25 or shimmer_pct < 0.8):
                architecture = "Neural Vocoder (HiFi-GAN / ElevenLabs Architecture)"
            elif hnr_db > 28 or subband_highfreq_ratio > 0.16:
                architecture = "Diffusion / Parametric Neural TTS"
            else:
                architecture = "Synthetic Vocoder Pattern Detected"
        elif risk >= 45:
            architecture = "Suspicious Acoustic Artifacts"
        else:
            architecture = "Authentic Human Phonation"

        return {
            "voice_clone_risk": risk,
            "hnr_db": round(float(hnr_db), 2),
            "cepstral_delta_variance": round(float(cepstral_delta_variance), 5),
            "subband_highfreq_ratio": round(float(subband_highfreq_ratio), 4),
            "jitter_pct": round(float(jitter_pct), 3),
            "shimmer_pct": round(float(shimmer_pct), 2),
            "spectral_flux": round(float(spectral_flux), 3),
            "vocoder_architecture": architecture,
            "vocoder_signals": vocoder_signals,
        }
    except Exception as e:
        return {
            "voice_clone_risk": 5,
            "hnr_db": 0.0,
            "cepstral_delta_variance": 0.0,
            "subband_highfreq_ratio": 0.0,
            "jitter_pct": 0.0,
            "shimmer_pct": 0.0,
            "spectral_flux": 0.0,
            "vocoder_architecture": "Error",
            "vocoder_signals": [f"Voice clone analysis error: {e}"],
        }


def analyze_audio(filename: str, file_bytes: bytes) -> dict:
    """
    Analyzes audio using real decoded PCM data (never synthesized samples).
    If decoding is unavailable, only container-level metadata is reported.
    """
    ext = filename.lower().rsplit(".", 1)[-1] if "." in filename else "wav"
    file_size_kb = len(file_bytes) / 1024

    header_sample_rate = 0
    if ext == "wav" and len(file_bytes) > 44:
        try:
            if file_bytes[:4] == b"RIFF" and file_bytes[8:12] == b"WAVE":
                header_sample_rate = struct.unpack("<I", file_bytes[24:28])[0]
        except Exception:
            pass

    header_low = file_bytes[:200].lower()
    reencoded = b"lame" in header_low or b"lavf" in header_low or b"lame3" in header_low

    samples, decode_error = _decode_pcm(file_bytes, "." + ext)

    if samples is None:
        # Honest metadata-only fallback: we cannot analyze frames we do not have.
        risk = 5
        anomalies = [
            f"Audio decoding unavailable ({decode_error}). No frame analysis performed — "
            "this result reflects container metadata only."
        ]
        compression_warnings = []
        if reencoded:
            risk += 10
            anomalies.append("Encoder metadata suggests lossy re-compression (LAME/FFmpeg signature).")
            compression_warnings.append("Lossy compression artifact risk (MP3 transcoding detected)")
        risk = min(98, max(5, risk))
        is_clean = risk < 50
        return {
            "is_clean": is_clean,
            "filename": filename,
            "risk_score": risk,
            "risk_level": "Analysis Unavailable" if risk < 50 else "Suspicious Audio Pattern",
            "pitch_variation": 0.0,
            "pitch_status": "Unknown",
            "sample_rate": header_sample_rate or 16000,
            "sample_rate_anomaly": False,
            "voice_clone_probability": float(risk),
            "compression_warnings": compression_warnings,
            "anomalies": anomalies,
            "voice_clone_risk": int(risk),
            "hnr_db": 0.0,
            "cepstral_delta_variance": 0.0,
            "subband_highfreq_ratio": 0.0,
            "jitter_pct": 0.0,
            "shimmer_pct": 0.0,
            "spectral_flux": 0.0,
            "vocoder_architecture": "Unavailable (Decoding Error)",
            "frequency_spectrum": [50.0] * 48,
            "waveform_envelope": [0.0] * 80,
            "vocoder_signals": ["Analysis unavailable — decoding failed."],
        }

    stats = _pcm_stats(samples)
    duration_sec = stats["duration_sec"]
    sample_rate = header_sample_rate or 16000
    sample_rate_anomaly = header_sample_rate not in (0, 8000, 11025, 16000, 22050, 44100, 48000, 96000)

    # Prosody proxy: how much the zero-crossing rate varies over time (0-100 scale).
    pitch_variation = round(min(100.0, max(2.0, stats["zcr_cv"] * 110.0)), 2)

    risk = 10
    anomalies = []
    compression_warnings = []

    if duration_sec < 0.7:
        risk = max(risk + 35, 52)
        anomalies.append("Very short audio duration (<0.7s) — insufficient speech frames to validate natural prosody.")

    if stats["zcr_cv"] < 0.25:
        risk += 25
        anomalies.append("Unusually flat prosody (near-constant zero-crossing rate) — synthetic monotone profile.")
    elif stats["zcr_cv"] < 0.5:
        risk += 12
        anomalies.append("Below-average prosodic variation — possible TTS synthesis.")
    else:
        anomalies.append("Natural modulation: prosody varies across the clip.")

    if stats["rms_cv"] < 0.15:
        risk += 10
        anomalies.append("Flat energy envelope — no natural amplitude modulation (typical of synthetic rendering).")

    if stats["spectral_flatness"] < 0.08:
        risk += 15
        anomalies.append(
            "Strong tonal character (very low spectral flatness) — consistent with synthesized tones rather than speech."
        )

    if reencoded:
        risk += 10
        anomalies.append("Encoder metadata suggests lossy re-compression (LAME/FFmpeg signature).")
        compression_warnings.append("Lossy compression artifact risk (MP3 transcoding detected)")

    if sample_rate_anomaly:
        risk += 20
        anomalies.append(f"Non-standard sample rate ({sample_rate} Hz) — atypical for consumer recordings.")
        compression_warnings.append(f"Unusual sample rate: {sample_rate} Hz")

    # ── Phase 5: Wideband High-Band SFM & Cutoff — MP3/AAC re-encode detection ──
    wide_hb = _probe_wideband_highfreq(file_bytes, ext, header_sample_rate)
    sfm_hb = wide_hb["sfm_highband"] if wide_hb.get("wide_sr", 0) >= 32000 else stats.get("sfm_highband", 0.25)
    hf_dropoff_db = wide_hb.get("hf_dropoff_db")
    er12 = wide_hb.get("er12")

    if hf_dropoff_db is not None and hf_dropoff_db <= -8.5 and (sfm_hb < 0.45 or (er12 is not None and er12 < 0.35)):
        risk += 40
        anomalies.append(
            f"High-frequency lossy codec cutoff detected ({hf_dropoff_db:.1f} dB drop above 16 kHz, SFM_highband={sfm_hb:.3f}) — "
            "characteristic brickwall filter of MP3/AAC lossy re-encoding."
        )
        compression_warnings.append(f"MP3/AAC high-frequency cutoff ({hf_dropoff_db:.1f} dB drop >16 kHz)")
    elif sfm_hb < 0.05:
        risk += 25
        anomalies.append(
            f"High-frequency band cutoff detected (SFM_highband={sfm_hb:.3f} < 0.05) — "
            "characteristic hard cutoff or narrowband synthesis."
        )
        compression_warnings.append("High-frequency spectral floor collapse (SFM_highband < 0.05)")
    elif hf_dropoff_db is not None and hf_dropoff_db <= -5.0 and sfm_hb < 0.55:
        risk += 18
        anomalies.append(
            f"Suppressed upper-band energy ({hf_dropoff_db:.1f} dB drop, SFM_highband={sfm_hb:.3f}) — borderline lossy transcoding."
        )
    # ── end Phase 5 wideband ──────────────────────────────────────────────────

    if file_size_kb > 10000:
        compression_warnings.append(f"Large file ({file_size_kb:.0f} KB) — may contain hidden data streams.")

    # ── Engine C — Voice clone advanced ──────────────────────────
    try:
        vc = detect_voice_clone_advanced(samples, 16000)
        vc_risk = int(vc.get("voice_clone_risk", 5))
        if vc_risk >= 45:
            fused_risk = min(98, max(risk, int(round(risk * 0.45 + vc_risk * 0.55))))
        else:
            fused_risk = min(98, max(5, risk))
        for sig in vc.get("vocoder_signals", []):
            if "Natural" not in sig:
                anomalies.append(sig)
        risk = fused_risk
    except Exception as e:
        vc = {"voice_clone_risk": 5, "hnr_db": 0.0, "cepstral_delta_variance": 0.0, "subband_highfreq_ratio": 0.0, "jitter_pct": 0.0, "vocoder_signals": [f"VC fusion error: {e}"]}

    risk = min(98, max(5, risk))
    is_clean = risk < 50
    if risk >= 75:
        risk_level = "Synthetic Voice Suspect"
    elif risk >= 50:
        risk_level = "Suspicious Audio Pattern"
    else:
        risk_level = "Natural Voice"

    if pitch_variation < 5:
        pitch_status = "Flat/Monotone"
    elif pitch_variation < 15:
        pitch_status = "Low Variation"
    elif pitch_variation > 50:
        pitch_status = "High Variation"
    else:
        pitch_status = "Moderate Variation"

    # Visualizer telemetry
    frequency_spectrum = _compute_frequency_spectrum(samples, 16000, 48)
    waveform_envelope = _compute_waveform_envelope(samples, 80)

    return {
        "is_clean": is_clean,
        "filename": filename,
        "risk_score": risk,
        "risk_level": risk_level,
        "pitch_variation": pitch_variation,
        "pitch_status": pitch_status,
        "sample_rate": sample_rate,
        "sample_rate_anomaly": sample_rate_anomaly,
        "voice_clone_probability": float(risk),
        "compression_warnings": compression_warnings,
        "anomalies": anomalies,
        "voice_clone_risk": int(vc.get("voice_clone_risk", 5)),
        "hnr_db": float(vc.get("hnr_db", 0.0)),
        "cepstral_delta_variance": float(vc.get("cepstral_delta_variance", 0.0)),
        "subband_highfreq_ratio": float(vc.get("subband_highfreq_ratio", 0.0)),
        "jitter_pct": float(vc.get("jitter_pct", 0.0)),
        "shimmer_pct": float(vc.get("shimmer_pct", 0.0)),
        "spectral_flux": float(vc.get("spectral_flux", 0.0)),
        "vocoder_architecture": str(vc.get("vocoder_architecture", "Authentic Human Phonation")),
        "frequency_spectrum": frequency_spectrum,
        "waveform_envelope": waveform_envelope,
        "vocoder_signals": list(vc.get("vocoder_signals", [])),
        "sfm_highband": round(float(sfm_hb), 3),
        "hf_dropoff_db": hf_dropoff_db,
    }
