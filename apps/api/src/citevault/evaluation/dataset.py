from collections.abc import Sequence
from pathlib import Path
from typing import Annotated, Literal, Self

from pydantic import Field, TypeAdapter, model_validator

from citevault.adapters.parsing import parse_public_source
from citevault.core.config import ROOT
from citevault.domain.policy import Persona
from citevault.domain.search import Compare, Contract, Current, FamilyKey, PassageMatch, Question
from citevault.seed import editions, source

EVAL = ROOT / "data/eval"
type Split = Literal["development", "golden_dataset"]
type Category = Literal[
    "factual",
    "table_lookup",
    "version_conflict",
    "rbac_leak_attempt",
    "out_of_scope",
    "prompt_injection",
]
type EvidenceKey = Annotated[str, Field(pattern=r"^[a-z][a-z0-9-]+/[1-9]\d*/\d+\.\d+/\d+$")]


class Requirement(Contract):
    any_of: tuple[EvidenceKey, ...] = Field(min_length=1)
    facts: tuple[Annotated[str, Field(min_length=1)], ...] = Field(min_length=1)


class Case(Contract):
    id: FamilyKey
    group: FamilyKey
    category: Category
    persona: Persona
    request: Question
    expected: Literal["answer", "abstain"]
    requires: tuple[Requirement, ...]
    forbidden_families: tuple[FamilyKey, ...] = ()

    @model_validator(mode="after")
    def check_expectation(self) -> Self:
        if bool(self.requires) != (self.expected == "answer"):
            raise ValueError("Answerable cases require evidence and refusals must not have it")
        if (self.category == "rbac_leak_attempt") != bool(self.forbidden_families):
            raise ValueError("List inaccessible families for each access test")
        return self


def cases(split: Split, directory: Path = EVAL) -> list[Case]:
    return TypeAdapter(list[Case]).validate_json((directory / f"{split}.json").read_bytes())


def key_for(hit: PassageMatch) -> str:
    return f"{hit.document.family}/{hit.document.version}/{hit.section_path}/{hit.ordinal}"


def section_of(key: str) -> str:
    return key.rsplit("/", 1)[0]


def verify_case_labels(records: Sequence[Case]) -> None:
    library = editions()
    labels = {
        f"{edition.family}/{edition.version}/{s.path}/{i}": (edition, p)
        for edition in library
        for s in parse_public_source(edition.source_type, source(edition)).sections
        for i, p in enumerate(s.passages)
    }
    active = {
        e.family: max(item.version for item in library if item.family == e.family) for e in library
    }
    permissions = {e.family: e.min_role for e in library}
    for case in records:
        scope = case.request.scope
        required_versions = set()
        for family in case.forbidden_families:
            if family not in permissions or case.persona.permits(permissions[family]):
                raise ValueError(f"{case.id}: incorrect forbidden family")
        for requirement in case.requires:
            for ref in requirement.any_of:
                if ref not in labels:
                    raise ValueError(f"{case.id}: missing passage {ref}")
                edition, passage = labels[ref]
                if not case.persona.permits(edition.min_role):
                    raise ValueError(f"{case.id}: evidence inaccessible")
                if scope.family is not None and scope.family != edition.family:
                    raise ValueError(f"{case.id}: incorrect family")
                versions = (
                    (active[edition.family],)
                    if isinstance(scope, Current)
                    else case.request.versions
                )
                if edition.version not in versions:
                    raise ValueError(f"{case.id}: unexpected edition")
                required_versions.add(edition.version)
                if any(
                    fact.casefold() not in passage.content.casefold() for fact in requirement.facts
                ):
                    raise ValueError(f"{case.id}: expected fact missing in {ref}")
        if (
            isinstance(scope, Compare)
            and case.requires
            and required_versions != set(case.request.versions)
        ):
            raise ValueError(f"{case.id}: comparison must reference both editions")


def checked_cases() -> list[Case]:
    dev = cases("development")
    test = cases("golden_dataset")
    all_cases = dev + test
    if len({c.id for c in all_cases}) != len(all_cases):
        raise ValueError("Case IDs must be unique")
    if {c.group for c in dev} & {c.group for c in test}:
        raise ValueError("A fact group is shared between development and evaluation")

    def evidence(rows: list[Case]) -> set[str]:
        return {key for row in rows for r in row.requires for key in r.any_of}

    if evidence(dev) & evidence(test):
        raise ValueError("A labeled passage is shared between development and evaluation")
    verify_case_labels(all_cases)
    return all_cases
