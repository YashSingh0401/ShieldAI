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
from app.cv_engine import perform_ela, _blockiness, detect_ai_generation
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


def test_blockiness_orders_images():
    grid = np.arange(32 * 32, dtype=np.uint8).reshape(32, 32) % 64
    blocks = np.kron(grid, np.ones((8, 8), dtype=np.uint8))
    smooth = np.tile(np.linspace(0, 255, 256, dtype=np.uint8), (256, 1))
    assert _blockiness(Image.fromarray(blocks)) > _blockiness(Image.fromarray(smooth))


def test_detect_ai_generation_returns_structured_output(clean_image_bytes):
    is_ai, probability, indicators = detect_ai_generation(clean_image_bytes, "photo.png", {})
    assert isinstance(is_ai, bool)
    assert 0 <= probability <= 100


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
