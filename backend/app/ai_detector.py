"""
Phase 2 — AI-Generated & Synthetic Composite Image Detector

Combines:
  1. Metadata / file-signature inspection (SD parameters chunks, EXIF Software, C2PA/IPTC strings)
  2. Physical camera sensor & frequency-domain forensics (pure NumPy/SciPy, CI/CPU safe):
       - 2D FFT radial power spectrum (upsampler grid spikes + high-freq attenuation)
       - Luminance-dependent Poisson photon shot-noise slope & micro-texture smoothness
       - YCbCr high-pass chrominance coupling (latent RGB decoder vs Bayer CFA)
  3. Optional OpenCLIP ViT-B-32 zero-shot real-vs-AI & composite probe (when open-clip-torch
     and cached/enabled weights are present).
"""

import io
import os
import numpy as np
from PIL import Image

from . import clip_engine

_AI_KEYWORDS = (
    "midjourney", "stable diffusion", "stablediffusion", "dall-e", "dalle",
    "generated", "artificial", "wombo", "flux", "gan", "synth", "imagen",
    "firefly", "ideogram", "leonardo", "recraft", "kling", "sora", "runway",
    "trainedalgorithmicmedia", "comfyui", "automatic1111", "invokeai",
)

_REAL_PROMPTS = [
    "an authentic unedited camera photograph with natural sensor grain and optical depth",
    "a candid smartphone or DSLR photograph of real people with natural imperfections",
    "an unretouched photojournalism picture taken with a real camera lens",
    "a real-world photograph without AI generation or digital face compositing",
]

_AI_PROMPTS = [
    "an AI-generated image created by Midjourney, Flux, Stable Diffusion, or DALL-E",
    "an AI-generated or AI-edited couple portrait combining two people with smooth synthetic skin",
    "a hyperrealistic neural-network digital render posing as a real photograph",
    "a synthetic generative AI composite photo with artificial lighting and airbrushed texture",
]

_cached_text_features = None


def _analyze_spectral_and_sensor(image_bytes: bytes) -> dict:
    """Extract CPU-lightweight FFT spectral, shot-noise, and chroma residual signals."""
    from scipy.ndimage import uniform_filter

    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    w_full, h_full = img.size

    # Native-pixel center crop up to 512x512 preserves micro-texture & upsampler peaks
    cw, ch = min(w_full, 512), min(h_full, 512)
    left = (w_full - cw) // 2
    top = (h_full - ch) // 2
    crop = img.crop((left, top, left + cw, top + ch))

    rgb = np.asarray(crop, dtype=np.float32)
    gray = 0.2989 * rgb[:, :, 0] + 0.5870 * rgb[:, :, 1] + 0.1140 * rgb[:, :, 2]

    metrics = {
        "crop_w": int(cw),
        "crop_h": int(ch),
        "lap_variance": 0.0,
        "grid_peak_ratio": 1.0,
        "hf_mid_ratio": 0.0,
        "shot_noise_corr": 0.0,
        "cb_cr_hf_corr": 0.0,
    }

    if min(cw, ch) < 96 or float(np.std(gray)) < 4.0:
        return {"score": 0, "indicators": [], "metrics": metrics}

    score = 0
    indicators = []

    # 1. Laplacian micro-texture variance
    lap = (
        -4.0 * gray[1:-1, 1:-1]
        + gray[:-2, 1:-1]
        + gray[2:, 1:-1]
        + gray[1:-1, :-2]
        + gray[1:-1, 2:]
    )
    lap_var = float(np.var(lap))
    metrics["lap_variance"] = round(lap_var, 2)
    if lap_var < 15.0:
        score += 24
        indicators.append("Attenuated high-frequency micro-texture variance (consistent with neural diffusion denoising).")
    elif lap_var > 3200.0:
        score += 20
        indicators.append("Artificial high-frequency sharpening spikes (consistent with latent upscaling).")

    # 2. 2D FFT Azimuthal Radial Power Spectrum on high-pass residual
    hp_gray = gray - uniform_filter(gray, size=3)
    win = np.outer(np.hanning(ch), np.hanning(cw))
    fft_mag = np.abs(np.fft.fftshift(np.fft.fft2((hp_gray - np.mean(hp_gray)) * win))) ** 2

    yy, xx = np.ogrid[:ch, :cw]
    cy, cx = ch / 2.0, cw / 2.0
    radius = np.sqrt(((yy - cy) / max(1.0, cy)) ** 2 + ((xx - cx) / max(1.0, cx)) ** 2) * 0.5

    bins = np.linspace(0.05, 0.49, 17)
    radial_means = []
    for i in range(len(bins) - 1):
        mask = (radius >= bins[i]) & (radius < bins[i + 1])
        if np.any(mask):
            radial_means.append(float(np.mean(fft_mag[mask])))
        else:
            radial_means.append(0.0)

    radial_arr = np.asarray(radial_means, dtype=np.float64)
    if len(radial_arr) >= 12:
        mid_power = float(np.mean(radial_arr[1:5]))
        high_power = float(np.mean(radial_arr[9:]))
        hf_mid_ratio = high_power / max(1e-9, mid_power)
        outer = radial_arr[7:]
        outer_med = float(np.median(outer))
        grid_peak_ratio = float(np.max(outer) / max(1e-9, outer_med)) if outer_med > 0 else 1.0

        metrics["hf_mid_ratio"] = round(hf_mid_ratio, 4)
        metrics["grid_peak_ratio"] = round(grid_peak_ratio, 2)

        if grid_peak_ratio >= 6.5 and min(cw, ch) >= 128:
            score += 26
            indicators.append(
                f"Periodic high-frequency 2D-FFT spectral peak ({grid_peak_ratio:.1f}× outer-band median — upsampler grid signature)."
            )
        # Edge-sharp image missing natural Nyquist noise floor
        edge_energy = float(np.percentile(np.abs(lap), 92))
        if hf_mid_ratio < 0.045 and edge_energy >= 12.0 and min(cw, ch) >= 160:
            score += 18
            indicators.append("Steep high-frequency spectral drop-off despite sharp edges (latent decoder roll-off).")

    # 3. Poisson Photon Shot-Noise Scaling across 32x32 smooth tiles
    step = 32
    smooth_lumas = []
    smooth_noises = []
    for y in range(1, ch - step - 1, step):
        for x in range(1, cw - step - 1, step):
            tile = gray[y : y + step, x : x + step]
            t_std = float(np.std(tile))
            if 1.2 <= t_std <= 22.0:
                t_hp = hp_gray[y : y + step, x : x + step]
                smooth_lumas.append(float(np.mean(tile)))
                smooth_noises.append(float(np.std(t_hp)))

    if len(smooth_lumas) >= 8:
        luma_arr = np.asarray(smooth_lumas, dtype=np.float64)
        noise_arr = np.asarray(smooth_noises, dtype=np.float64)
        noise_med = float(np.median(noise_arr))
        if np.std(luma_arr) > 5.0 and np.std(noise_arr) > 1e-4:
            corr = float(np.corrcoef(luma_arr, noise_arr)[0, 1])
            if np.isnan(corr):
                corr = 0.0
        else:
            corr = 0.0
        metrics["shot_noise_corr"] = round(corr, 3)

        if corr < -0.25 and noise_med < 3.5 and len(smooth_lumas) >= 10:
            score += 18
            indicators.append("Inverted/flat luminance-noise scaling across smooth regions (lacks CMOS Poisson photon shot noise).")

    # 4. Chrominance High-Pass Coupling
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    cb = -0.1687 * r - 0.3313 * g + 0.5 * b
    cr = 0.5 * r - 0.4187 * g - 0.0813 * b
    hp_cb = (cb - uniform_filter(cb, size=3)).ravel()
    hp_cr = (cr - uniform_filter(cr, size=3)).ravel()
    if hp_cb.size > 0 and float(np.std(hp_cb)) > 0.25 and float(np.std(hp_cr)) > 0.25:
        cb_cr_hf = abs(float(np.corrcoef(hp_cb, hp_cr)[0, 1]))
        if not np.isnan(cb_cr_hf):
            metrics["cb_cr_hf_corr"] = round(cb_cr_hf, 3)
            if cb_cr_hf > 0.82:
                score += 22
                indicators.append(f"Strongly coupled high-frequency chrominance residuals ({cb_cr_hf:.2f} — typical of generative RGB decoders).")
            elif cb_cr_hf > 0.72:
                score += 14
                indicators.append(f"Elevated high-frequency Cb/Cr coupling ({cb_cr_hf:.2f}).")

    return {"score": score, "indicators": indicators, "metrics": metrics}


def _clip_ai_probability(image_bytes: bytes):
    """Run OpenCLIP zero-shot real-vs-AI & composite classification if enabled & available."""
    global _cached_text_features
    if not clip_engine.is_clip_enabled():
        return None
    if not clip_engine._load_clip():
        return None

    try:
        import torch

        model = clip_engine._clip_model
        preprocess = clip_engine._clip_preprocess
        tokenizer = clip_engine._clip_tokenizer

        if _cached_text_features is None:
            with torch.no_grad():
                real_toks = tokenizer(_REAL_PROMPTS)
                ai_toks = tokenizer(_AI_PROMPTS)
                real_f = model.encode_text(real_toks)
                ai_f = model.encode_text(ai_toks)
                real_f = real_f / real_f.norm(dim=-1, keepdim=True)
                ai_f = ai_f / ai_f.norm(dim=-1, keepdim=True)
                _cached_text_features = (real_f, ai_f)

        real_f, ai_f = _cached_text_features
        img = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        if min(img.size) < 64 or float(np.std(np.asarray(img, dtype=np.float32))) < 4.0:
            return None

        tensor = preprocess(img).unsqueeze(0)
        with torch.no_grad():
            img_f = model.encode_image(tensor)
            img_f = img_f / img_f.norm(dim=-1, keepdim=True)
            real_sim = float((img_f @ real_f.T).mean().item())
            ai_sim = float((img_f @ ai_f.T).mean().item())

        # Conservative logit scaling (temp=28) so probabilities stay calibrated in [8..94]
        margin = (ai_sim - real_sim) * 28.0
        ai_prob = 100.0 / (1.0 + float(np.exp(-margin)))
        return {
            "ai_prob": round(ai_prob, 1),
            "real_sim": round(real_sim, 4),
            "ai_sim": round(ai_sim, 4),
        }
    except Exception:
        return None


def detect_ai_generation_detailed(image_bytes: bytes, filename: str, metadata: dict) -> dict:
    """
    Evaluate whether an image is AI-generated or synthetically composited.
    Returns:
      {is_ai, probability, indicators, model, metrics}
    """
    probability = 10.0
    indicators = []
    metadata = metadata or {}

    # 1. Filename markers
    fn_lower = str(filename or "").lower()
    for kw in _AI_KEYWORDS:
        if kw in fn_lower:
            probability = max(probability, 85.0)
            indicators.append(f"Filename contains AI generation signature keyword ('{kw}').")
            break

    # 2. EXIF / PNG chunk markers
    meta_blob = " ".join(
        str(metadata.get(k, "")).lower()
        for k in ("Software", "Artist", "UserComment", "ImageDescription", "Make", "Model")
    )
    if any(kw in meta_blob for kw in _AI_KEYWORDS):
        probability = max(probability, 95.0)
        indicators.append("EXIF metadata tags contain known AI generator strings.")

    try:
        header_lower = image_bytes[:65536].lower()
        sd_signatures = (b"parameters", b"negative prompt", b"steps:", b"cfg scale:", b"samplers", b"comfyui")
        if any(sig in header_lower for sig in sd_signatures):
            probability = max(probability, 98.0)
            indicators.append("Embedded generation parameters detected in image file headers.")
    except Exception:
        pass

    # 3. Spectral & physical camera sensor forensics (CPU)
    spec_metrics = {}
    try:
        spec = _analyze_spectral_and_sensor(image_bytes)
        spec_metrics = spec.get("metrics", {})
        if spec["score"] > 0:
            probability = max(probability, min(88.0, 12.0 + spec["score"]))
            indicators.extend(spec["indicators"])
    except Exception:
        pass

    # 4. Missing camera EXIF only gently nudges real web-sized photos (never triggers alone)
    has_make_model = "Make" in metadata or "Model" in metadata
    if not has_make_model and len(metadata) <= 2 and spec_metrics.get("crop_w", 0) >= 128:
        probability = max(probability, min(55.0, probability + 10.0))
        if probability >= 35.0:
            indicators.append("No camera Make/Model EXIF hardware metadata present.")

    # 5. Optional OpenCLIP neural head
    model_name = "Spectral-Sensor Forensics (CPU)"
    clip_res = _clip_ai_probability(image_bytes)
    if clip_res is not None:
        model_name = "Spectral-Sensor + OpenCLIP ViT-B-32"
        spec_metrics["clip_real_sim"] = clip_res["real_sim"]
        spec_metrics["clip_ai_sim"] = clip_res["ai_sim"]
        spec_metrics["clip_ai_prob"] = clip_res["ai_prob"]
        # Blend neural semantic judgement with physical spectral score
        blended = 0.45 * probability + 0.55 * clip_res["ai_prob"]
        probability = max(probability, blended) if clip_res["ai_prob"] >= 62.0 else blended
        if clip_res["ai_prob"] >= 60.0:
            indicators.append(
                f"OpenCLIP vision-language probe leans synthetic/composited ({clip_res['ai_prob']:.0f}% vs real photo prompts)."
            )

    prob_int = int(min(99, max(5, round(probability))))
    is_ai = prob_int >= 55

    return {
        "is_ai": is_ai,
        "probability": prob_int,
        "indicators": indicators,
        "model": model_name,
        "metrics": spec_metrics,
    }


def detect_ai_generation(image_bytes: bytes, filename: str, metadata: dict) -> tuple:
    """Backwards-compatible 3-tuple wrapper returning (is_ai, probability, indicators)."""
    res = detect_ai_generation_detailed(image_bytes, filename, metadata)
    return res["is_ai"], res["probability"], res["indicators"]
