"""Only an original policy may set an audience. Later editions inherit family metadata."""

import unicodedata
from dataclasses import dataclass
from datetime import date, datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import Field, StrictBool, field_validator

from citevault.domain.evidence import Edition
from citevault.domain.policy import Department, Persona, SourceType
from citevault.domain.search import Contract, FamilyKey, Version

MAX_BYTES = 10 * 1024 * 1024
MAX_MARKDOWN = 1024 * 1024
MAX_PAGES = 40


class NewPolicy(Contract):
    mode: Literal["new"]
    family: FamilyKey
    title: str = Field(
        min_length=1,
        max_length=160,
        pattern=r"^[^\x00-\x1f\x7f-\x9f<>]+$",
    )
    code: str = Field(pattern=r"^[A-Z]{2,6}-[0-9]{2,6}$")
    department: Department
    min_role: Persona

    @field_validator("title")
    @classmethod
    def plain_title(cls, title: str) -> str:
        if any(unicodedata.category(c) in {"Cf", "Zl", "Zp"} for c in title):
            raise ValueError("Use a single line of plain text.")
        return title


class NewEdition(Contract):
    mode: Literal["edition"]
    family: FamilyKey


class Submission(Contract):
    request_id: UUID
    target: NewPolicy | NewEdition = Field(discriminator="mode")
    effective_from: date
    source_type: SourceType
    embed_requested: StrictBool = False


class JobState(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    OBSOLETE = "obsolete"
    FAILED = "failed"


class Stage(StrEnum):
    WAITING = "waiting"
    READING = "reading"
    EMBEDDING = "embedding"
    PUBLISHING = "publishing"
    DONE = "done"
    FAILED = "failed"


class Problem(StrEnum):
    INVALID = "invalid_document"
    TIMEOUT = "parse_timeout"
    PROVIDER = "provider_unavailable"
    DISABLED = "embedding_disabled"
    EXPIRED = "lease_expired"
    WRITE = "write_failed"
    INTERNAL = "internal_error"


class ImportStatus(Contract):
    id: UUID
    document_id: UUID
    family: FamilyKey
    version: Version
    title: str
    min_role: Persona
    state: JobState
    stage: Stage
    progress: int = Field(ge=0, le=100)
    attempts: int = Field(ge=0)
    max_attempts: int
    updated_at: datetime
    next_attempt_at: datetime | None
    problem: Problem | None
    embed_requested: bool
    vector_count: int


@dataclass(frozen=True)
class Lease:
    id: UUID
    document_id: UUID
    token: UUID
    attempt: int
    embed_requested: bool


@dataclass(frozen=True)
class SourceFile:
    edition: Edition
    content: bytes
    pages: int


class InvalidUpload(ValueError):
    """The supplied file or metadata is outside the import contract."""


class Conflict(ValueError):
    """The request conflicts with a prior upload or an existing policy."""


class LeaseLost(Exception):
    """The caller is no longer authorized to update this job."""
