from datetime import datetime
from typing import Optional, Dict
from pydantic import BaseModel, Field, field_validator

class ScamReportBase(BaseModel):
    report_type: str = Field(..., description="Category of scam: phishing_link, scam_call, fake_app, fraud_website, other")
    title: str = Field(..., min_length=3, max_length=100, description="Short descriptive title of the scam")
    scam_content: Optional[str] = Field(None, max_length=300, description="The phone number, link, or email address involved")
    description: str = Field(..., min_length=10, max_length=1000, description="Detailed description of the scam mechanism")
    location: Optional[str] = Field(None, max_length=100, description="City/State where the scam occurred")

class ScamReportCreate(ScamReportBase):
    @field_validator('report_type')
    @classmethod
    def validate_report_type(cls, v: str) -> str:
        allowed = {'phishing_link', 'scam_call', 'fake_app', 'fraud_website', 'other'}
        if v not in allowed:
            raise ValueError(f"report_type must be one of {allowed}")
        return v

class ScamReportResponse(ScamReportBase):
    id: int
    upvotes: int
    is_hidden: bool = False
    created_at: datetime

    # Pydantic configuration to enable reading ORM models directly
    model_config = {
        "from_attributes": True
    }

class ScamReportUpvoteResponse(BaseModel):
    id: int
    upvotes: int

    model_config = {
        "from_attributes": True
    }

class ScamCommentBase(BaseModel):
    author: str = Field(..., min_length=2, max_length=50, description="Author's name or username")
    content: str = Field(..., min_length=1, max_length=500, description="Comment text content")

class ScamCommentCreate(ScamCommentBase):
    pass

class ScamCommentResponse(ScamCommentBase):
    id: int
    report_id: int
    created_at: datetime

    model_config = {
        "from_attributes": True
    }


class GoogleAuthRequest(BaseModel):
    credential: str = Field(..., description="Google OAuth credential JWT token")


class ImageUrlVerifyRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2000, description="Public image URL to verify")


class ScanHistoryResponse(BaseModel):
    id: int
    scan_type: str
    target: str
    risk_score: float
    status: str
    timestamp: datetime

    model_config = {
        "from_attributes": True
    }

class AudioVerifyResponse(BaseModel):
    is_clean: bool
    filename: str
    risk_score: float
    risk_level: str
    pitch_variation: float
    pitch_status: str
    sample_rate: int
    sample_rate_anomaly: bool
    voice_clone_probability: float
    compression_warnings: list[str]
    anomalies: list[str]
    # Engine C — Voice Clone advanced (optional, defaults for backwards compat)
    voice_clone_risk: Optional[float] = None
    hnr_db: Optional[float] = None
    cepstral_delta_variance: Optional[float] = None
    subband_highfreq_ratio: Optional[float] = None
    jitter_pct: Optional[float] = None
    shimmer_pct: Optional[float] = None
    spectral_flux: Optional[float] = None
    vocoder_architecture: Optional[str] = None
    frequency_spectrum: Optional[list[float]] = None
    waveform_envelope: Optional[list[float]] = None
    vocoder_signals: Optional[list[str]] = None
    sfm_highband: Optional[float] = None
    hf_dropoff_db: Optional[float] = None
    scan_id: Optional[int] = None


class AuthResponse(BaseModel):
    token: str = Field(..., description="Session JWT token")
    user: Dict[str, str] = Field(..., description="User info (name, email, avatar)")
