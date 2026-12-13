"""Unit tests for the four detection engines.

These tests are offline: URL analysis is lexical, cv_engine runs on generated
PIL images, and audio/video engines are exercised through their honest
metadata-only fallback paths (no ffmpeg required in CI).
"""
import io

import numpy as np
import pytest
from PIL import Image

from app import audio_engine, video_engine
from app.cv_engine import perform_ela, perform_ela_detailed, _blockiness, detect_ai_generation
from app.url_engine import analyze_url, calculate_shannon_entropy


# ─── URL Engine (lexical, fully offline) ─────────────────────────────────────

def test_url_clean_site_is_safe():
    result = analyze_url("https://example.com")
    assert result["risk_score"] == 5
    assert result["risk_level"] == "Low Risk (Safe)"


def test_url_insecure_http_adds_risk():
    result = analyze_url("http://example.com")
    assert result["risk_score"] >= 25


def test_url_typosquatting_is_high_risk():
    result = analyze_url("http://paytm-kyc-verify-update.in/auth")
    assert result["risk_score"] >= 70
    assert result["risk_level"] == "High Risk (Phishing Suspect)"
    assert any(flag["type"] == "danger" for flag in result["flags"])


def test_url_suspicious_tld():
    result = analyze_url("https://free-gift-coupon.xyz")
    assert result["risk_score"] >= 20


def test_url_adult_xxx_tld_flagged():
    result = analyze_url("fpo.xxx")
    assert result["risk_score"] >= 35
    assert result["levelClass"] in ("suspicious", "phishing")
    assert any("Adult TLD" in f["text"] or ".xxx" in f["text"] for f in result["flags"])
    assert "feed_coverage" in result["live_meta"]


def test_url_bare_domain_https_to_http_fallback(monkeypatch):
    from app import url_engine
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delenv("PYTEST_RUNNING", raising=False)
    monkeypatch.setattr(url_engine.socket, "getaddrinfo", lambda *a, **kw: [(2, 1, 6, "", ("93.184.216.34", 0))])

    calls = []

    class _FakeResp:
        status_code = 200
        history = []
        headers = {"server": "nginx"}

        class _Url:
            scheme = "http"
            host = "fpo.xxx"
        url = _Url()

    class _FakeClient:
        def __init__(self, *a, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def get(self, target_url, **kw):
            calls.append(target_url)
            if target_url.startswith("https://"):
                raise url_engine.httpx.ConnectError("TLS refused")
            return _FakeResp()

    monkeypatch.setattr(url_engine.httpx, "Client", _FakeClient)
    probe = url_engine._probe_live_dns_and_http("fpo.xxx", "fpo.xxx")
    assert calls == ["https://fpo.xxx", "http://fpo.xxx"]
    assert probe["tls_available"] is False
    assert any("No HTTPS Endpoint" in f["text"] for f in probe["live_flags"])


def test_url_entropy_is_stable():
    assert calculate_shannon_entropy("a") == 0.0
    assert calculate_shannon_entropy("ab") == 1.0


# ─── Image / cv_engine ───────────────────────────────────────────────────────

def _image_bytes(img):
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture()
def clean_image_bytes():
    img = Image.fromarray(np.linspace(0, 255, 256 * 256, dtype=np.uint8).reshape(256, 256))
    return _image_bytes(img.convert("RGB"))


def test_clean_image_low_risk(clean_image_bytes):
    _, risk_score, anomalies = perform_ela(clean_image_bytes)
    assert risk_score <= 20
    assert any("single-compression" in a for a in anomalies)


def test_tampered_image_high_risk():
    rng = np.random.default_rng(42)
    base = rng.integers(0, 255, size=(256, 256, 3), dtype=np.uint8)
    patch = np.dstack([np.indices((64, 64)).sum(axis=0) % 255] * 3).astype(np.uint8)
    base[96:160, 96:160] = patch
    tampered = _image_bytes(Image.fromarray(base, "RGB"))
    _, risk_score, anomalies = perform_ela(tampered)
    assert risk_score >= 40
    assert any("Non-uniform" in a or "localized" in a for a in anomalies)


def test_localized_small_splice_detected_via_hotspots():
    """A ~4% localized composite patch should trigger tiled ELA / noise discrepancy even when global high_diff_pct < 25%."""
    rng = np.random.default_rng(123)
    yy, xx = np.mgrid[0:512, 0:512]
    # Smooth gradient + uniform film grain saved cleanly once
    base = np.stack([
        ((xx * 255) // 512),
        ((yy * 255) // 512),
        128 + ((np.sin(xx / 18.0) * 40).astype(np.int32)),
    ], axis=-1).astype(np.float32)
    base = np.clip(base + rng.normal(0, 2.0, size=base.shape), 0, 255).astype(np.uint8)
    clean_buf = io.BytesIO()
    Image.fromarray(base).save(clean_buf, format="JPEG", quality=92)
    clean_arr = np.array(Image.open(io.BytesIO(clean_buf.getvalue())).convert("RGB"))

    # Spliced 96x96 patch (~3.5% area) from a harsher-compressed / sharper source
    patch_noise = np.clip(120 + rng.normal(0, 26.0, size=(96, 96, 3)), 0, 255).astype(np.uint8)
    patch_buf = io.BytesIO()
    Image.fromarray(patch_noise).save(patch_buf, format="JPEG", quality=55)
    patch_arr = np.array(Image.open(io.BytesIO(patch_buf.getvalue())).convert("RGB"))

    clean_arr[180:276, 180:276] = patch_arr
    comp_buf = io.BytesIO()
    Image.fromarray(clean_arr).save(comp_buf, format="JPEG", quality=92)
    composite_bytes = comp_buf.getvalue()

    detail = perform_ela_detailed(composite_bytes)
    assert detail["risk_score"] >= 40
    assert len(detail["hotspots"]) >= 1
    for hs in detail["hotspots"]:
        assert 0.0 <= hs["x"] <= 1.0 and 0.0 <= hs["y"] <= 1.0
        assert 0.0 < hs["w"] <= 1.0 and 0.0 < hs["h"] <= 1.0


def test_clean_gradient_has_no_hotspots(clean_image_bytes):
    detail = perform_ela_detailed(clean_image_bytes)
    assert detail["risk_score"] <= 20
    assert detail["hotspots"] == []


def test_blockiness_orders_images():
    grid = np.arange(32 * 32, dtype=np.uint8).reshape(32, 32) % 64
    blocks = np.kron(grid, np.ones((8, 8), dtype=np.uint8))
    smooth = np.tile(np.linspace(0, 255, 256, dtype=np.uint8), (256, 1))
    assert _blockiness(Image.fromarray(blocks)) > _blockiness(Image.fromarray(smooth))


def test_detect_ai_generation_returns_structured_output(clean_image_bytes):
    is_ai, probability, indicators = detect_ai_generation(clean_image_bytes, "photo.png", {})
    assert isinstance(is_ai, bool)
    assert 0 <= probability <= 100


def test_ai_detector_flags_periodic_upsampler_and_smooth_diffusion():
    """Images with GAN/VAE periodic upsampler FFT peaks + attenuated micro-texture should flag >= 55."""
    from app.ai_detector import detect_ai_generation_detailed

    h, w = 256, 256
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # Smooth gradient base with sharp edges + periodic 4px upsampler checkerboard grid in spatial residual
    base = 128.0 + 60.0 * np.sin(xx / 45.0) * np.cos(yy / 45.0)
    grid_artifact = 6.0 * (((xx.astype(int) % 4 == 0).astype(np.float32) * 2 - 1) * ((yy.astype(int) % 4 == 0).astype(np.float32) * 2 - 1))
    # Strong coupled chroma + low-variance smooth regions
    r = np.clip(base + grid_artifact, 0, 255)
    g = np.clip(base + grid_artifact * 0.9, 0, 255)
    b = np.clip(base - grid_artifact * 0.8, 0, 255)
    arr = np.stack([r, g, b], axis=-1).astype(np.uint8)
    raw = _image_bytes(Image.fromarray(arr))

    detail = detect_ai_generation_detailed(raw, "render_001.png", {})
    assert detail["is_ai"] is True
    assert detail["probability"] >= 55
    assert len(detail["indicators"]) >= 1


# ─── Audio Engine (fallback path, no ffmpeg) ─────────────────────────────────

def test_audio_fallback_is_honest_when_ffmpeg_missing(monkeypatch):
    monkeypatch.setattr(audio_engine, "_ffmpeg_binary", lambda: None)
    result = audio_engine.analyze_audio("clip.wav", b"RIFFxxxxWAVEjunk")
    assert result["is_clean"] is True
    assert result["risk_score"] == 5
    assert result["risk_level"] == "Analysis Unavailable"
    assert any("no frame analysis" in a.lower() for a in result["anomalies"])


def test_audio_pcm_stats_isolate_prosody():
    rng = np.random.default_rng(7)
    quiet_monotone = np.sin(2 * np.pi * 440 * np.arange(16000 * 2) / 16000).astype(np.float32) * 0.3
    varied_speech = (rng.normal(size=16000 * 2) * 0.5).astype(np.float32)
    quiet_stats = audio_engine._pcm_stats(quiet_monotone)
    varied_stats = audio_engine._pcm_stats(varied_speech)
    assert quiet_stats["zcr_cv"] < varied_stats["zcr_cv"]


def test_voice_clone_detector_identifies_synthetic_monotone():
    # Pure tone simulates robotic / monotone synthetic source with zero natural jitter/shimmer
    sr = 16000
    t = np.arange(sr * 2) / sr
    synthetic_clip = (np.sin(2 * np.pi * 220 * t) * 16384).astype(np.float32)
    vc = audio_engine.detect_voice_clone_advanced(synthetic_clip, sr)

    assert "voice_clone_risk" in vc
    assert vc["voice_clone_risk"] > 50
    assert "shimmer_pct" in vc
    assert "spectral_flux" in vc
    assert "vocoder_architecture" in vc
    assert len(vc["vocoder_signals"]) > 0


def test_audio_frequency_spectrum_and_waveform_envelope():
    rng = np.random.default_rng(42)
    samples = (rng.normal(size=16000) * 8000).astype(np.float32)
    spectrum = audio_engine._compute_frequency_spectrum(samples, 16000, 48)
    envelope = audio_engine._compute_waveform_envelope(samples, 80)

    assert len(spectrum) == 48
    assert all(5.0 <= val <= 100.0 for val in spectrum)
    assert len(envelope) == 80
    assert all(0.0 <= val <= 100.0 for val in envelope)


def test_audio_sfm_highband_wideband_cutoff():
    import wave
    rng = np.random.default_rng(11)
    sr = 44100
    n = sr * 2
    t = np.arange(n) / sr
    natural = np.sin(2 * np.pi * 220 * t) + 0.08 * rng.normal(size=n)
    # Real lossy codec lowpass at 11.5 kHz: 10.5..11.5 kHz retains energy, >11.5 kHz drops steeply
    fft_n = np.fft.rfft(natural)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    fft_n[freqs > 11500] *= 0.02
    lossy = np.fft.irfft(fft_n, n=n)
    assert audio_engine._sfm_highband(natural, sr=sr) > 0.7
    assert audio_engine._sfm_highband(lossy, sr=sr) < 0.45

    pcm = np.clip(lossy * 20000, -32767, 32767).astype("<i2")
    wav_buf = io.BytesIO()
    with wave.open(wav_buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())
    probe = audio_engine._probe_wideband_highfreq(wav_buf.getvalue(), "wav", sr)
    assert probe["hf_dropoff_db"] is not None and probe["hf_dropoff_db"] <= -15.0


def test_audio_benchmark_samples_if_present():
    from pathlib import Path
    adir = Path(__file__).resolve().parent / "benchmark_data" / "audio"
    if not adir.exists():
        pytest.skip("benchmark_data/audio not present")
    for p in sorted((adir / "clean").glob("*.wav")):
        res = audio_engine.analyze_audio(p.name, p.read_bytes())
        assert res["risk_score"] < 50, f"{p.name} false-positived with {res['risk_score']}"
    for p in sorted((adir / "modified").glob("*.wav")):
        res = audio_engine.analyze_audio(p.name, p.read_bytes())
        assert res["risk_score"] >= 50, f"{p.name} missed with {res['risk_score']}"


# ─── Video Engine (fallback path, no ffmpeg) ─────────────────────────────────

def test_video_fallback_is_honest_when_ffmpeg_missing(monkeypatch):
    monkeypatch.setattr(video_engine, "_check_ffmpeg", lambda: False)
    result = video_engine.analyze_video("clip.mp4", b"\x00\x00\x00\x18ftypmp42")
    assert result["is_clean"] is True
    assert result["risk_score"] == 5
    assert result["risk_level"] == "Analysis Unavailable"
    assert len(result["timeline"]) == 20
    assert all(item["status"] == "clean" for item in result["timeline"])
    assert "c2pa" in result


# ─── Engine G: C2PA & Provenance Manifest Verification ───────────────────────

from app import c2pa_engine


def test_c2pa_unsigned_media():
    result = c2pa_engine.verify_c2pa_manifest(b"\xff\xd8\xff\xe0\x00\x10JFIF" + b"\x00" * 100, "photo.jpg")
    assert result["has_c2pa"] is False
    assert result["verdict"] == "UNSIGNED_MEDIA"
    assert result["status"] == "none"


def test_c2pa_isobmff_uuid_detection():
    payload = b"\x00\x00\x00\x28uuid" + c2pa_engine.C2PA_UUID_BYTES + b"\x00" * 16
    result = c2pa_engine.verify_c2pa_manifest(payload, "video.mp4")
    assert result["has_c2pa"] is True
    assert "uuid:c2pa" in result["manifest_box_types"]


def test_c2pa_xmp_ai_generation_manifest():
    xmp_sample = (
        b'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        b'<rdf:Description xmlns:c2pa="http://c2pa.org/" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">'
        b'<c2pa:claim_generator>Adobe Firefly 2.0</c2pa:claim_generator>'
        b'<c2pa:action>c2pa.created</c2pa:action>'
        b'<iptcExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia</iptcExt:DigitalSourceType>'
        b'</rdf:Description></rdf:RDF></x:xmpmeta>'
    )
    result = c2pa_engine.verify_c2pa_manifest(b"\xff\xd8\xff\xe1\x02\x00" + xmp_sample + b"\xff\xd9", "ai_art.jpg")
    assert result["has_c2pa"] is True
    assert result["verdict"] == "GENERATIVE_AI"
    assert result["status"] == "certified_synthetic"
    assert result["claim_generator"] == "Adobe Firefly 2.0"
    assert "trainedAlgorithmicMedia" in (result["digital_source_type"] or "")
    assert result["confidence"] >= 95


def test_c2pa_hardware_camera_provenance():
    xmp_hw = (
        b'<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        b'<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        b'<rdf:Description xmlns:c2pa="http://c2pa.org/" xmlns:iptcExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/">'
        b'<c2pa:claim_generator>Leica M11-P Hardware C2PA</c2pa:claim_generator>'
        b'<c2pa:action>c2pa.captured</c2pa:action>'
        b'<iptcExt:DigitalSourceType>http://cv.iptc.org/newscodes/digitalsourcetype/digitalCapture</iptcExt:DigitalSourceType>'
        b'</rdf:Description></rdf:RDF></x:xmpmeta>'
    )
    result = c2pa_engine.verify_c2pa_manifest(b"\xff\xd8\xff\xe1\x02\x00" + xmp_hw + b"\xff\xd9", "leica_photo.jpg")
    assert result["has_c2pa"] is True
    assert result["verdict"] == "HARDWARE_ORIGINAL"
    assert result["status"] == "verified_authentic"
    assert result["risk_discount"] < 0


def test_c2pa_stripped_remnants():
    stripped_payload = b"\xff\xd8" + b"urn:c2pa:manifest:uuid:9999-aaaa contentcredentials" + b"\xff\xd9"
    result = c2pa_engine.verify_c2pa_manifest(stripped_payload, "reencoded.jpg")
    assert result["has_c2pa"] is False
    assert result["verdict"] == "STRIPPED_REMNANT"
    assert result["status"] == "stripped"


# ─── Engine D: PRNU Sensor Fingerprinting & Bayer CFA Tests ─────────────────

from app.cv_engine import prnu_fingerprint_score
from scipy.ndimage import uniform_filter


def test_prnu_camera_sensor_bayer_detection():
    rng = np.random.default_rng(77)
    h, w = 128, 128
    base = uniform_filter(rng.uniform(60, 180, (h, w)), size=8).astype(np.float32)
    # Inject synthetic Bayer CFA 2x2 grid + PRNU noise floor
    bayer = np.tile([[1.2, -0.6], [-0.6, 1.0]], (h // 2, w // 2))
    simulated_camera = np.clip(base + bayer * 3.0 + rng.normal(0, 3.5, (h, w)), 0, 255).astype(np.uint8)

    buf = io.BytesIO()
    Image.fromarray(simulated_camera).save(buf, format="PNG")
    result = prnu_fingerprint_score(buf.getvalue())

    assert "prnu_risk" in result
    assert "sensor_verdict" in result
    assert "bayer_cfa_periodicity" in result
    assert result["bayer_cfa_periodicity"] > 0.05
    assert result["noise_std"] >= 2.0
    assert result["sensor_noise_preview"] is not None
    assert result["sensor_noise_preview"].startswith("data:image/png;base64,")


def test_prnu_synthetic_latent_detection():
    rng = np.random.default_rng(99)
    h, w = 128, 128
    # Oversmoothed image simulating AI diffusion output with zero camera sensor noise
    smooth_ai = uniform_filter(rng.uniform(80, 160, (h, w)), size=16).astype(np.uint8)

    buf = io.BytesIO()
    Image.fromarray(smooth_ai).save(buf, format="PNG")
    result = prnu_fingerprint_score(buf.getvalue())

    assert result["prnu_risk"] >= 35
    assert result["noise_std"] < 2.0
    assert result["bayer_cfa_periodicity"] < 0.05
    assert any("PRNU absent" in s or "Depressed" in s or "Absent Bayer" in s for s in result["prnu_signals"])


def test_prnu_tiny_image_guard():
    tiny = np.zeros((16, 16), dtype=np.uint8)
    buf = io.BytesIO()
    Image.fromarray(tiny).save(buf, format="PNG")
    result = prnu_fingerprint_score(buf.getvalue())

    assert result["prnu_risk"] == 5
    assert result["sensor_verdict"] == "UNDETERMINED"


# ─── Video Phase 4: Re-Encode, Overlay Hotspots, AI Frame Tests ───────────────

def test_video_masked_blockiness_excludes_clean_stripes():
    stripes = np.zeros((160, 256), dtype=np.uint8)
    for idx, val in enumerate([20, 80, 140, 210]):
        stripes[:, idx * 64 : (idx + 1) * 64] = val
    ratio, den = video_engine._masked_blockiness(stripes, block=16)
    assert ratio <= 1.2
    assert den < 0.08


def test_video_spatial_overlay_hotspots_detects_pasted_checkerbox():
    frame = np.full((240, 320, 3), 30, dtype=np.uint8)
    for y in range(64, 128):
        for x in range(96, 192):
            frame[y, x] = 235 if ((x // 4 + y // 4) % 2) else 25
    detected, hotspots, signals = video_engine._detect_spatial_overlay_hotspots([frame, frame])
    assert detected is True
    assert len(hotspots) >= 1
    assert any("overlay" in s.lower() for s in signals)


def test_video_benchmark_samples_if_present():
    from pathlib import Path
    vdir = Path(__file__).resolve().parent / "benchmark_data" / "video"
    if not vdir.exists():
        pytest.skip("benchmark_data/video not present")
    for p in sorted((vdir / "clean").glob("*.mp4")):
        res = video_engine.analyze_video(p.name, p.read_bytes())
        assert res["risk_score"] < 40, f"{p.name} false-positived with {res['risk_score']}"
    for p in sorted((vdir / "modified").glob("*.mp4")):
        res = video_engine.analyze_video(p.name, p.read_bytes())
        assert res["risk_score"] >= 50, f"{p.name} missed with {res['risk_score']}"
