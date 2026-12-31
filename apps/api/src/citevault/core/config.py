import os
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = (
    Path(os.environ["CITEVAULT_ROOT"])
    if "CITEVAULT_ROOT" in os.environ
    else Path(__file__).resolve().parents[5]
)


class DatabaseSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT / ".env",
        env_prefix="CITEVAULT_",
        extra="ignore",
        env_file_encoding="utf-8",
        hide_input_in_errors=True,
    )

    db_host: str = "127.0.0.1"
    db_port: int = Field(default=56432, gt=0, le=65535)
    db_name: Literal["citevault", "citevault_test", "citevault_study"] = "citevault"


class ReaderSettings(DatabaseSettings):
    app_password: SecretStr = Field(min_length=24)


class AppSettings(ReaderSettings):
    session_secret: SecretStr = Field(min_length=32)
    enable_live: bool = False
    allow_upload: bool = False
    worker_embeddings: bool = False
    record_traces: bool = False
    search_rpm: int = Field(default=120, ge=1, le=1000)
    live_query_limit: int = Field(default=12, ge=0, le=1000)


class AuditSettings(DatabaseSettings):
    audit_password: SecretStr = Field(min_length=24)


class IntakeSettings(DatabaseSettings):
    intake_password: SecretStr = Field(min_length=24)


class GeminiSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=ROOT / ".env",
        env_prefix="CITEVAULT_",
        extra="ignore",
        env_file_encoding="utf-8",
        hide_input_in_errors=True,
    )
    gemini_api_key: SecretStr = Field(min_length=20)
    embedding_interval: float = Field(default=16.0, ge=1.0, le=90.0)
    generation_interval: float = Field(default=13.0, ge=1.0, le=90.0)


class OwnerSettings(DatabaseSettings):
    owner_password: SecretStr = Field(min_length=24)


class WorkerSettings(DatabaseSettings):
    worker_password: SecretStr = Field(min_length=24)
    worker_embeddings: bool = False
    worker_parser: Literal["text", "docling"] = "text"
    lease_seconds: int = Field(default=180, ge=15, le=900)
    poll_seconds: float = Field(default=1, ge=0.1, le=30)
    parse_timeout: int = Field(default=120, ge=2, le=120)


class BootstrapSettings(DatabaseSettings):
    postgres_password: SecretStr = Field(validation_alias="POSTGRES_PASSWORD", min_length=16)
    owner_password: SecretStr = Field(min_length=24)
    worker_password: SecretStr = Field(min_length=24)
    app_password: SecretStr = Field(min_length=24)
    intake_password: SecretStr = Field(min_length=24)
    audit_password: SecretStr = Field(min_length=24)
