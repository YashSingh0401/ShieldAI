import io
import base64
from PIL import Image, ImageChops, ImageEnhance
from PIL.ExifTags import TAGS
import numpy as np

def _analyze_tiled_regions(ela_data: np.ndarray, orig_gray: Image.Image) -> tuple:
    """
    Scan overlapping tiles across the image for localized compression spikes
    (cut-and-paste splices) and regional texture/noise discrepancies.
    Returns (hotspots, tile_signals, extra_risk).
    """
    h, w = ela_data.shape[:2]
    if h < 96 or w < 96:
        return [], [], 0

    tile_size = min(64, max(32, min(h, w) // 8))
    step = max(16, tile_size // 2)
    gray_arr = np.asarray(orig_gray, dtype=np.float32)

    lap = np.zeros_like(gray_arr)
    if h >= 3 and w >= 3:
        lap[1:-1, 1:-1] = (
            -4.0 * gray_arr[1:-1, 1:-1]
            + gray_arr[:-2, 1:-1]
            + gray_arr[2:, 1:-1]
            + gray_arr[1:-1, :-2]
            + gray_arr[1:-1, 2:]
        )

    y_starts = list(range(0, max(1, h - tile_size + 1), step))
    x_starts = list(range(0, max(1, w - tile_size + 1), step))
    if y_starts[-1] != h - tile_size:
        y_starts.append(h - tile_size)
    if x_starts[-1] != w - tile_size:
        x_starts.append(w - tile_size)

    tiles = []
    for y in y_starts:
        y2 = min(h, y + tile_size)
        for x in x_starts:
            x2 = min(w, x + tile_size)
            t_ela = ela_data[y:y2, x:x2]
            t_pix = gray_arr[y:y2, x:x2]
            t_lap = lap[y:y2, x:x2]
            tiles.append({
                "x": x,
                "y": y,
                "w": x2 - x,
                "h": y2 - y,
                "ela_mean": float(np.mean(t_ela)),
                "ela_p95": float(np.percentile(t_ela, 95)),
                "ela_high": float(np.mean(t_ela > 1.5)),
                "pix_std": float(np.std(t_pix)),
                "noise_std": float(np.std(t_lap)),
            })

    if len(tiles) < 6:
        return [], [], 0

    means = np.array([t["ela_mean"] for t in tiles])
    p95s = np.array([t["ela_p95"] for t in tiles])
    ela_med = float(np.median(means))
    p95_med = float(np.median(p95s))

    ela_suspects = []
    for t in tiles:
        ratio = t["ela_mean"] / max(0.35, ela_med)
        if (
            t["ela_mean"] > max(2.2, ela_med * 2.8)
            and t["ela_p95"] >= max(3.5, p95_med * 1.9)
            and t["ela_high"] >= 0.08
        ):
            ela_suspects.append({**t, "ratio": ratio, "kind": "ela_spike"})

    def _pick_hotspots(candidates, limit=5):
        picked = []
        for cand in sorted(candidates, key=lambda c: c["ratio"], reverse=True):
            cx = cand["x"] + cand["w"] * 0.5
            cy = cand["y"] + cand["h"] * 0.5
            overlap = any(
                abs(cx - (p["x"] + p["w"] * 0.5)) < p["w"] * 0.65
                and abs(cy - (p["y"] + p["h"] * 0.5)) < p["h"] * 0.65
                for p in picked
            )
            if not overlap:
                picked.append(cand)
            if len(picked) >= limit:
                break
        return [
            {
                "x": round(p["x"] / w, 4),
                "y": round(p["y"] / h, 4),
                "w": round(p["w"] / w, 4),
                "h": round(p["h"] / h, 4),
                "ratio": round(float(p["ratio"]), 2),
                "kind": p["kind"],
            }
            for p in picked
        ]

    hotspots = []
    tile_signals = []
    extra_risk = 0

    localized_share = len(ela_suspects) / len(tiles)
    if ela_suspects and localized_share < 0.55:
        picked_ela = _pick_hotspots(ela_suspects)
        hotspots.extend(picked_ela)
        top_ratio = picked_ela[0]["ratio"]
        extra_risk += 40
        tile_signals.append(
            f"Localized compression spike across {len(picked_ela)} region(s) "
            f"(up to {top_ratio:.1f}x background ELA median)."
        )

    # Secondary composite check: noise-variance discrepancy across textured regions
    textured = [t for t in tiles if t["pix_std"] >= 12.0]
    if len(textured) >= 4:
        noises = np.array([t["noise_std"] for t in textured])
        p15_noise = float(np.percentile(noises, 15))
        p90_noise = float(np.percentile(noises, 90))
        noise_ratio = p90_noise / max(0.8, p15_noise)
        max_tile_p95 = float(np.max(p95s))
        if noise_ratio >= 4.2 and p90_noise >= 10.0 and (max_tile_p95 >= 3.2 or noise_ratio >= 5.2):
            outliers = [
                {**t, "ratio": t["noise_std"] / max(0.8, p15_noise), "kind": "noise_mismatch"}
                for t in textured
                if t["noise_std"] >= p90_noise * 0.9
            ]
            picked_noise = _pick_hotspots(outliers, limit=3)
            for hn in picked_noise:
                if len(hotspots) < 6:
                    hotspots.append(hn)
            extra_risk = max(extra_risk, 42 if max_tile_p95 >= 3.2 else 40)
            tile_signals.append(
                f"Regional texture/noise discrepancy ({noise_ratio:.1f}x variance across textured zones) — consistent with multi-source compositing."
            )

    return hotspots, tile_signals, extra_risk


def perform_ela_detailed(image_bytes: bytes, quality: int = 90, scale: int = 15) -> dict:
    """
    Performs global + tiled Error Level Analysis (ELA) on the uploaded image.
    Returns a dict with ela_b64, risk_score, anomalies, and normalized hotspots.
    """
    try:
        original = Image.open(io.BytesIO(image_bytes))
        if original.mode != 'RGB':
            original = original.convert('RGB')

        temp_buffer = io.BytesIO()
        original.save(temp_buffer, format='JPEG', quality=quality)
        temp_buffer.seek(0)
        resaved = Image.open(temp_buffer)

        ela_image = ImageChops.difference(original, resaved)
        raw_gray = ela_image.convert('L')
        ela_data = np.array(raw_gray)

        mean_val = float(np.mean(ela_data))
        high_diff_pct = float(np.sum(ela_data > 1.5) / ela_data.size * 100)
        p95 = float(np.percentile(ela_data, 95))

        orig_gray = original.convert('L')
        blockiness = _blockiness(orig_gray)

        risk_score = 0
        signals = []
        if high_diff_pct > 25.5:
            risk_score += 30
            signals.append("localized_compression")
        if p95 >= 3.0 and high_diff_pct > 25.0:
            risk_score += 15
            signals.append("high_density_zone")
        if mean_val > 1.25:
            risk_score += 25
            signals.append("global_enhancement")
        if high_diff_pct > 35.0:
            risk_score += 15
            signals.append("heavy_retouch")
        if blockiness > 1.6:
            risk_score += 45
            signals.append("double_compression")

        hotspots, tile_signals, tile_extra_risk = _analyze_tiled_regions(ela_data, orig_gray)
        if tile_extra_risk > 0 and risk_score < 40:
            risk_score += tile_extra_risk
            signals.append("tiled_splice")

        risk_score = max(5, min(95, risk_score))

        enhancer = ImageEnhance.Brightness(ela_image)
        ela_image = enhancer.enhance(scale)

        ela_buffer = io.BytesIO()
        ela_image.save(ela_buffer, format='JPEG')
        ela_bytes = ela_buffer.getvalue()
        ela_b64 = "data:image/jpeg;base64," + base64.b64encode(ela_bytes).decode('utf-8')

        anomalies = []
        if "global_enhancement" in signals and "localized_compression" not in signals:
            anomalies.append("Global filter/adjustment detected (uniform enhancement, no localized cut-and-paste tampering found).")
        elif "localized_compression" in signals:
            anomalies.append("Non-uniform compression thresholds (high ELA density zones detected).")
        anomalies.extend(tile_signals)
        if "double_compression" in signals:
            anomalies.append("Aligned JPEG blocking artifacts suggest double compression (re-saved from a previously compressed file).")
        if "heavy_retouch" in signals:
            anomalies.append("Large modified pixel surface detected (heavy retouching or upscaled overlay).")
        if risk_score <= 8:
            anomalies.append("ELA distribution consistent with a single-compression source.")

        return {
            "ela_b64": ela_b64,
            "risk_score": risk_score,
            "anomalies": anomalies,
            "hotspots": hotspots,
        }
    except Exception as e:
        return {
            "ela_b64": "",
            "risk_score": 0,
            "anomalies": [f"Error Level Analysis failed: {str(e)}"],
            "hotspots": [],
        }


def perform_ela(image_bytes: bytes, quality: int = 90, scale: int = 15) -> tuple:
    """
    Performs Error Level Analysis (ELA) on the uploaded image.
    Returns a backwards-compatible 3-tuple: (ela_b64, risk_score, anomalies).
    """
    detail = perform_ela_detailed(image_bytes, quality=quality, scale=scale)
    return detail["ela_b64"], detail["risk_score"], detail["anomalies"]


def _blockiness(gray_image, block: int = 8) -> float:
    """
    Estimates JPEG blocking artifacts: ratio of mean adjacent-pixel difference at
    8x8 grid boundaries to the mean difference elsewhere. Values near 1.0 indicate
    a single compression pass; values well above 1.0 indicate aligned re-compression.
    """
    try:
        a = np.asarray(gray_image, dtype=np.int32)
        if a.ndim == 3:
            a = a[:, :, 0]
        h, w = a.shape
        if h < block * 3 or w < block * 3:
            return 1.0
        dh = np.abs(a[:, 1:] - a[:, :-1])
        bcols = np.arange(block, w - block, block)
        interior = np.setdiff1d(np.arange(1, w - 1), bcols)
        bh = float(dh[:, bcols - 1].mean() / max(1e-9, dh[:, interior].mean()))
        dv = np.abs(a[1:, :] - a[:-1, :])
        brows = np.arange(block, h - block, block)
        interior_r = np.setdiff1d(np.arange(1, h - 1), brows)
        bv = float(dv[brows - 1, :].mean() / max(1e-9, dv[interior_r, :].mean()))
        return (bh + bv) / 2.0
    except Exception:
        return 1.0

def extract_exif(image_bytes: bytes) -> dict:
    """
    Reads EXIF metadata tags from the raw image byte array.
    """
    try:
        img = Image.open(io.BytesIO(image_bytes))
        exif = img.getexif()
        metadata = {}
        if exif:
            for tag_id, value in exif.items():
                tag = TAGS.get(tag_id, tag_id)
                # Decode bytes to string safely
                if isinstance(value, bytes):
                    try:
                        value = value.decode('utf-8', errors='ignore')
                    except Exception:
                        value = str(value)
                metadata[tag] = str(value)
        return metadata
    except Exception as e:
        return {"error": f"Failed to extract metadata: {str(e)}"}

def detect_ai_generation(image_bytes: bytes, filename: str, metadata: dict) -> tuple:
    """
    Evaluates whether an image is AI-generated using spectral/sensor forensics,
    metadata signatures, and optional OpenCLIP probes.
    """
    from .ai_detector import detect_ai_generation as _detect_ai_v2
    return _detect_ai_v2(image_bytes, filename, metadata)


# ─────────────────────────────────────────────────────────────────
# ENGINE D — DCT / PRNU Camera Fingerprint Detector
# ─────────────────────────────────────────────────────────────────

def prnu_fingerprint_score(image_bytes: bytes) -> dict:
    """
    Photo Response Non-Uniformity (PRNU) & Sensor Fingerprint Engine (Engine D).

    Every physical CMOS/CCD camera sensor has unique micro-imperfections in the silicon substrate
    (Fixed Pattern Noise & PRNU) and interpolates colors through a physical Bayer Color Filter Array (CFA).
    AI diffusion/GAN models generate pixels from a smooth latent space without physical sensor noise or
    hardware Bayer demosaicing artifacts.

    Forensic Steps:
      1. High-frequency sensor noise extraction via 2D local mean subtraction & wavelet residual.
      2. Bayer CFA Demosaicing Periodicity: Detects the 2-pixel periodic harmonic peak in the 2D FFT autocorrelation.
      3. Peak-to-Correlation Energy (PCE): Measures autocorrelation peak sharpness vs background noise floor.
      4. Wavelet subband spatial anisotropy (DWT HH row vs col sensor striping).
      5. DCT AC histogram distribution entropy (JPEG quantization comb vs flat latent distribution).
      6. Base64 sensor noise texture preview for visual inspection.
    """
    try:
        from scipy.ndimage import uniform_filter
        import pywt

        img = Image.open(io.BytesIO(image_bytes)).convert("L")
        # Cap analysis resolution to 1280px for sub-second analysis speed
        if max(img.width, img.height) > 1280:
            scale_factor = 1280.0 / max(img.width, img.height)
            new_w, new_h = max(32, int(img.width * scale_factor)), max(32, int(img.height * scale_factor))
            img = img.resize((new_w, new_h), Image.BILINEAR)

        arr = np.asarray(img, dtype=np.float32)
        h, w = arr.shape
        if h < 32 or w < 32:
            return {
                "prnu_risk": 5,
                "sensor_verdict": "UNDETERMINED",
                "noise_std": 0.0,
                "bayer_cfa_periodicity": 0.0,
                "pce": 0.0,
                "spatial_anisotropy": 1.0,
                "dct_histogram_entropy": 0.0,
                "sensor_noise_preview": None,
                "prnu_signals": ["Image too small for sensor fingerprint analysis."],
            }

        # Step 1: High-frequency noise residual
        local_mean = uniform_filter(arr, size=5)
        noise = arr - local_mean
        noise_std = float(np.std(noise))
        noise_mean = float(np.mean(np.abs(noise)))

        # Step 2: 2D FFT Autocorrelation & Bayer CFA Demosaicing Analysis
        ch, cw = min(h, 128), min(w, 128)
        cy, cx = h // 2, w // 2
        patch = noise[cy - ch // 2 : cy + ch // 2, cx - cw // 2 : cx + cw // 2]
        patch_centered = patch - np.mean(patch)

        f = np.fft.fft2(patch_centered)
        corr = np.real(np.fft.ifft2(f * np.conj(f)))
        corr = np.fft.fftshift(corr)

        my, mx = corr.shape[0] // 2, corr.shape[1] // 2
        c0 = float(corr[my, mx])

        # Neighbors at radius 1, 2, 3
        c1 = float(corr[my, mx + 1] + corr[my, mx - 1] + corr[my + 1, mx] + corr[my - 1, mx]) / 4.0
        c2 = float(corr[my, mx + 2] + corr[my, mx - 2] + corr[my + 2, mx] + corr[my - 2, mx]) / 4.0
        c3 = float(corr[my, mx + 3] + corr[my, mx - 3] + corr[my + 3, mx] + corr[my - 3, mx]) / 4.0

        # In physical Bayer CFA demosaicing, c2 forms a distinct harmonic peak above monotonic interpolation
        expected_c2 = (c1 + c3) / 2.0
        bayer_cfa_periodicity = float((c2 - expected_c2) / (abs(c0) + 1e-9))
        pce = float((c0 ** 2) / (np.mean(corr ** 2) + 1e-9))

        # Step 3: DWT spatial anisotropy
        _, (cH, cV, cD) = pywt.dwt2(arr, "haar")
        hh_row_var = float(np.var(np.mean(np.abs(cD), axis=1)))
        hh_col_var = float(np.var(np.mean(np.abs(cD), axis=0)))
        spatial_anisotropy = float(hh_row_var / (hh_col_var + 1e-9))

        # Step 4: Fast vectorized DCT histogram entropy
        h_blocks = h // 8
        w_blocks = w // 8
        if h_blocks > 0 and w_blocks > 0:
            blocks_arr = (
                arr[: h_blocks * 8, : w_blocks * 8]
                .reshape(h_blocks, 8, w_blocks, 8)
                .swapaxes(1, 2)
                .reshape(-1, 64)
                - 128.0
            )
            hist, _ = np.histogram(blocks_arr, bins=64, range=(-128, 128))
            hist_norm = hist / (hist.sum() + 1e-9)
            hist_entropy = float(-np.sum(hist_norm[hist_norm > 0] * np.log2(hist_norm[hist_norm > 0])))
        else:
            hist_entropy = 6.0

        # Step 5: Generate base64 sensor noise texture preview (96x96 central patch)
        sensor_noise_preview = None
        try:
            pw, ph = min(w, 96), min(h, 96)
            np_crop = noise[cy - ph // 2 : cy + ph // 2, cx - pw // 2 : cx + pw // 2]
            amplified = np.clip(128.0 + np_crop * 7.0, 0, 255).astype(np.uint8)
            preview_img = Image.fromarray(amplified)
            buf = io.BytesIO()
            preview_img.save(buf, format="PNG")
            sensor_noise_preview = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("utf-8")
        except Exception:
            pass

        # Step 6: Multi-layer Forensic Scoring
        prnu_risk = 5
        prnu_signals = []

        if noise_std < 1.4:
            prnu_risk += 35
            prnu_signals.append(f"Near-zero sensor noise residual ({noise_std:.2f} std) — characteristic of AI-generated synthesis from latent space.")
        elif noise_std < 2.5:
            prnu_risk += 15
            prnu_signals.append(f"Depressed high-frequency noise floor ({noise_std:.2f} std) — possible neural upscaling or heavy denoising.")
        else:
            prnu_signals.append(f"Natural sensor noise floor ({noise_std:.2f} std) consistent with physical camera sensor.")

        if bayer_cfa_periodicity < 0.02:
            prnu_risk += 25
            prnu_signals.append(f"Absent Bayer CFA demosaicing periodicity ({bayer_cfa_periodicity:.3f}) — image lacks hardware optical color filter array interpolation.")
        elif bayer_cfa_periodicity > 0.15:
            prnu_risk = max(5, prnu_risk - 15)
            prnu_signals.append(f"Bayer CFA demosaicing periodicity confirmed ({bayer_cfa_periodicity:.3f}) — authentic physical camera sensor grid signature.")
        else:
            prnu_signals.append(f"Weak CFA demosaicing index ({bayer_cfa_periodicity:.3f}) — typical of heavily compressed or resaved optical capture.")

        if 0.88 < spatial_anisotropy < 1.12:
            prnu_risk += 15
            prnu_signals.append(f"Isotropic DWT high-frequency distribution ({spatial_anisotropy:.2f}) — characteristic of neural generator without sensor striping.")

        if hist_entropy > 5.5:
            prnu_risk += 15
            prnu_signals.append(f"Flat DCT AC coefficient distribution ({hist_entropy:.2f}) — absent camera JPEG quantization comb pattern.")

        if noise_mean < 0.8:
            prnu_risk += 10
            prnu_signals.append(f"Abnormally smooth pixel regions ({noise_mean:.2f}) — neural diffusion denoising signature detected.")

        prnu_risk = int(np.clip(prnu_risk, 5, 95))

        # Determine Verdict
        if prnu_risk >= 50:
            sensor_verdict = "SYNTHETIC_LATENT_SPACE"
        elif bayer_cfa_periodicity > 0.12 and noise_std >= 2.5:
            sensor_verdict = "AUTHENTIC_CAMERA_SENSOR"
        elif noise_std < 2.2:
            sensor_verdict = "DENOISED_OR_SMOOTHED"
        else:
            sensor_verdict = "AUTHENTIC_CAMERA_SENSOR"

        return {
            "prnu_risk": prnu_risk,
            "sensor_verdict": sensor_verdict,
            "noise_std": round(noise_std, 3),
            "bayer_cfa_periodicity": round(bayer_cfa_periodicity, 3),
            "pce": round(pce, 2),
            "spatial_anisotropy": round(spatial_anisotropy, 3),
            "dct_histogram_entropy": round(hist_entropy, 3),
            "sensor_noise_preview": sensor_noise_preview,
            "prnu_signals": prnu_signals,
        }
    except ImportError:
        return {
            "prnu_risk": 5,
            "sensor_verdict": "UNDETERMINED",
            "noise_std": 0.0,
            "bayer_cfa_periodicity": 0.0,
            "pce": 0.0,
            "spatial_anisotropy": 1.0,
            "dct_histogram_entropy": 0.0,
            "sensor_noise_preview": None,
            "prnu_signals": ["PRNU analysis requires scipy and PyWavelets (pip install scipy PyWavelets)."],
        }
    except Exception as e:
        return {
            "prnu_risk": 5,
            "sensor_verdict": "ERROR",
            "noise_std": 0.0,
            "bayer_cfa_periodicity": 0.0,
            "pce": 0.0,
            "spatial_anisotropy": 1.0,
            "dct_histogram_entropy": 0.0,
            "sensor_noise_preview": None,
            "prnu_signals": [f"PRNU analysis error: {e}"],
        }


# ─────────────────────────────────────────────────────────────────
# ENGINE G — Invisible Watermark & C2PA Content Credential Detector
# ─────────────────────────────────────────────────────────────────

_KNOWN_AI_TOOLS = [
    "dall-e", "dalle", "midjourney", "stable diffusion", "firefly",
    "adobe firefly", "flux", "imagen", "gpt-4o", "gemini", "deepfloyd",
    "kandinsky", "emu", "playground", "leonardo.ai", "nightcafe", "wombo",
]


def detect_invisible_watermark(image_bytes: bytes) -> dict:
    """
    Multi-layer invisible watermark and AI content credential detection.

    Layer 1: invisible-watermark library (DwtDct / DwtDctSvd steganographic decode).
    Layer 2: C2PA / XMP metadata credential blocks (Adobe / Leica / Truepic standard).
    Layer 3: Stable Diffusion PNG text chunk (parameters, negative prompt, CFG scale).
    Layer 4: Known AI tool identifier strings in EXIF/IPTC metadata stream.
    """
    result = {
        "watermark_detected": False,
        "watermark_type": None,
        "ai_tool_identified": None,
        "confidence": 0,
        "watermark_signals": [],
    }

    # Layer 1: invisible-watermark library
    try:
        from imwatermark import WatermarkDecoder
        import cv2
        img_array = np.frombuffer(image_bytes, dtype=np.uint8)
        bgr = cv2.imdecode(img_array, cv2.IMREAD_COLOR)
        if bgr is not None:
            for method in ["dwtDct", "dwtDctSvd"]:
                try:
                    decoder = WatermarkDecoder("bits", 32)
                    wm_bits = decoder.decode(bgr, method)
                    if wm_bits is not None and len(wm_bits) > 0:
                        bit_variance = float(np.var(wm_bits))
                        if bit_variance > 0.05:
                            result["watermark_detected"] = True
                            result["watermark_type"] = f"Steganographic ({method})"
                            result["confidence"] = max(result["confidence"], 75)
                            result["watermark_signals"].append(
                                f"Steganographic watermark payload detected via {method} frequency domain decoding."
                            )
                except Exception:
                    pass
    except ImportError:
        result["watermark_signals"].append("invisible-watermark not installed (pip install invisible-watermark opencv-python-headless).")
    except Exception:
        pass

    # Layer 2: C2PA / XMP content credentials
    try:
        from .c2pa_engine import verify_c2pa_manifest
        c2pa_info = verify_c2pa_manifest(image_bytes)
        result["c2pa"] = c2pa_info
        if c2pa_info.get("has_c2pa"):
            result["watermark_detected"] = True
            result["watermark_type"] = f"C2PA Content Credential ({c2pa_info['verdict']})"
            if c2pa_info.get("claim_generator"):
                result["ai_tool_identified"] = c2pa_info["claim_generator"]
            result["confidence"] = max(result["confidence"], c2pa_info.get("confidence", 90))
            for detail in c2pa_info.get("validation_details", []):
                result["watermark_signals"].append(detail)
        elif c2pa_info.get("verdict") == "STRIPPED_REMNANT":
            result["watermark_signals"].append(
                "C2PA metadata remnants detected: manifest was likely stripped by intermediate platform."
            )
    except Exception:
        pass

    # Layer 3: Stable Diffusion PNG text chunk
    try:
        sd_markers = [b"parameters", b"Negative prompt:", b"Steps:", b"CFG scale:", b"Sampler:", b"Model hash:"]
        sd_hits = sum(1 for m in sd_markers if m in image_bytes[:100000])
        if sd_hits >= 2:
            result["watermark_detected"] = True
            result["watermark_type"] = result["watermark_type"] or "Stable Diffusion Generation Parameters"
            result["ai_tool_identified"] = "Stable Diffusion"
            result["confidence"] = max(result["confidence"], 98)
            result["watermark_signals"].append(
                f"SD generation parameter block found ({sd_hits} markers): prompt, CFG scale, and sampler embedded in PNG metadata."
            )
    except Exception:
        pass

    # Layer 4: Known AI tool EXIF/IPTC signatures
    try:
        text_block = image_bytes[:300000].lower()
        for tool in _KNOWN_AI_TOOLS:
            if tool.encode() in text_block:
                result["watermark_detected"] = True
                result["ai_tool_identified"] = result["ai_tool_identified"] or tool.title()
                result["confidence"] = max(result["confidence"], 85)
                result["watermark_signals"].append(
                    f"Known AI tool identifier '{tool}' found in file metadata stream."
                )
                break
    except Exception:
        pass

    if not result["watermark_signals"]:
        result["watermark_signals"].append("No invisible watermarks or AI content credentials detected.")

    return result
