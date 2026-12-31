from dataclasses import dataclass
from datetime import date
from typing import Literal
from uuid import UUID, uuid5

from pydantic import BaseModel, ConfigDict, Field

from citevault.domain.policy import Department, Persona, SourceType

type Bounds = tuple[float, float, float, float]
type PassageKind = Literal["table_row", "paragraph"]

_LIBRARY = UUID("5ef0e78d-370a-46c9-bbb6-aef51e0f6fb1")


class Edition(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    family: str = Field(pattern=r"^[a-z][a-z0-9-]{1,63}$")
    version: int = Field(ge=1)
    code: str = Field(pattern=r"^[A-Z]{2,6}-[0-9]{2,6}$")
    title: str = Field(min_length=1, max_length=160)
    department: Department
    min_role: Persona
    effective_from: date
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    file: str = Field(pattern=r"^[a-z0-9-]+\.(pdf|md)$")

    @property
    def document_id(self) -> UUID:
        return uuid5(_LIBRARY, f"{self.family}/{self.version}/{self.sha256}")

    @property
    def source_type(self) -> SourceType:
        return SourceType.PDF if self.file.endswith(".pdf") else SourceType.MARKDOWN


@dataclass(frozen=True, slots=True)
class Passage:
    kind: PassageKind
    content: str
    page: int
    bounds: Bounds | None


@dataclass(frozen=True, slots=True)
class Section:
    path: str
    heading: str
    passages: tuple[Passage, ...]

    @property
    def content(self) -> str:
        return "\n".join(p.content for p in self.passages)


@dataclass(frozen=True, slots=True)
class ParsedFile:
    pages: int
    sections: tuple[Section, ...]
