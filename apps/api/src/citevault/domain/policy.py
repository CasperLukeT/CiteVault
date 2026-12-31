from enum import StrEnum


class Persona(StrEnum):
    EMPLOYEE = "employee"
    MANAGER = "manager"
    HR_SECURITY = "hr_security"

    def permits(self, minimum: "Persona") -> bool:
        # This ordering mirrors the database enum. PostgreSQL enforces row visibility.
        return list(Persona).index(self) >= list(Persona).index(minimum)


class Department(StrEnum):
    HR = "hr"
    IT = "it"
    ENGINEERING = "engineering"
    SECURITY = "security"
    FINANCE = "finance"


class DocumentStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    SUPERSEDED = "superseded"
    ARCHIVED = "archived"


class SourceType(StrEnum):
    PDF = "pdf"
    MARKDOWN = "markdown"

    @property
    def suffix(self) -> str:
        return "pdf" if self == SourceType.PDF else "md"
