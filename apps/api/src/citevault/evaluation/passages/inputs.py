"""Fictional instructions. The pilot used eight rules before the separate inventory checks."""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import NamedTuple


class Rule(NamedTuple):
    name: str
    question: str
    fact: str
    contrast: str
    other: str


PILOT = [
    Rule(
        "receipt",
        "What is the field recorder rental cap?",
        "The field recorder rental cap is USD 240 per job.",
        "The lab camera rental cap is USD 125 per job.",
        "Field recorder rental requests go to the depot on Friday.",
    ),
    Rule(
        "loan",
        "When must I return a Kite loan van?",
        "Return a Kite loan van by Thursday.",
        "Return a Pine loan van by Tuesday.",
        "Fit the tow bar on a Kite loan van before collection.",
    ),
    Rule(
        "invoice",
        "How many working days do I have to contest a Riverton invoice?",
        "Contest a Riverton invoice within 12 working days.",
        "Contest a Fairfax invoice within 6 working days.",
        "A Riverton invoice needs a vendor number before payment.",
    ),
    Rule(
        "archive",
        "Who approves access to the Grove archive?",
        "The data steward approves access to the Grove archive.",
        "The lead curator approves access to the Birch archive.",
        "A Grove archive access request requires a signature.",
    ),
    Rule(
        "storage",
        "Where do I store the Redbank inspection logs?",
        "Store the Redbank inspection logs in the Eastgate records room.",
        "Store the Hillcrest inspection logs in the west annex.",
        "Redbank inspection logs must include the inspection date.",
    ),
    Rule(
        "visit",
        "What is the recharge code for Delta site visits?",
        "Use recharge code DP-7342 for Delta site visits.",
        "Use recharge code OR-5831 for Oak site visits.",
        "Delta site visits require approval from the site lead.",
    ),
    Rule(
        "service",
        "Which office issues a salvage permit?",
        "The Elm licensing office issues a salvage permit.",
        "The Ash licensing office issues a dock permit.",
        "Each salvage permit requires a site survey.",
    ),
    Rule(
        "portal",
        "How many unsuccessful sign-ins lock the payroll portal?",
        "Five unsuccessful sign-ins lock the payroll portal.",
        "Three unsuccessful sign-ins lock the vendor portal.",
        "A payroll portal account requires two-step verification.",
    ),
]

NOTES = (
    "Use the revised checklist for requests filed on or after 4/17/2026.",
    "Open NC-04/D in the shared register. Check boxes A, B and D.",
    "Record the job date (MM/DD/YY), origin, site ID and approver.",
    "Print the batch ID, e.g. N-07-451, on the top right of page 1.",
    "If Part II is missing, mark R-07 and keep a copy for the client.",
    "Select code 4.1 for a new job, 4.2 for an extension or 4.3 for a change.",
    "For an overnight stay, use addendum T-37/C and the 2026 mileage sheet.",
    "Supporting files may use PDF, PNG or JPG. Keep the name under 32 characters.",
    "The scanner at Bay 3 handles A4 and A5 pages, single or double sided.",
    "Route revisions via queue F-208, not the general mailbox.",
    "At handover, enter date, time (HH:MM), initials and the case number.",
    "Cross-check the case number against the original note in index 24-B.",
    "Use the yellow tag for a hold. Use the blue tag for a release.",
    "Follow schedule S-5 for public holidays and unplanned closures.",
    "Leave two copies with the shift lead and mark the last one FINAL.",
    "For a change after sign-off include the old and new values in row 3.",
)
POSITIONS = ("first", "middle", "last")


INVENTORY = [
    Rule(
        "deposit",
        "What is the deposit for overnight Ember lift hire?",
        "The deposit for overnight Ember lift hire is USD 90.",
        "The deposit for daytime Ember lift hire is USD 30.",
        "Overnight Ember lift hire requires a signed form.",
    ),
    Rule(
        "retention",
        "How long must I retain Harbor audit records?",
        "Retain Harbor audit records for 7 years.",
        "Retain Lake audit records for 2 years.",
        "Harbor audit records require a countersignature from Finance.",
    ),
    Rule(
        "cutoff",
        "When is the Alder courier cutoff for outbound parcels?",
        "The Alder courier cutoff for outbound parcels is 14:30.",
        "The Alder courier cutoff for inbound parcels is 11:00.",
        "Label outbound parcels for the Alder courier before handover.",
    ),
    Rule(
        "approver",
        "Who approves Solace mileage corrections above USD 75?",
        "The finance lead approves Solace mileage corrections above USD 75.",
        "The duty manager approves Solace mileage corrections up to USD 75.",
        "Solace mileage corrections above USD 75 require a second receipt.",
    ),
]

# Extra punctuation and short identifiers push even a 512-token pair over budget.
BINS = tuple(
    "Aisle "
    + chr(65 + i)
    + " bins "
    + ", ".join(f"{j:02}-{chr(65 + i)}/{(i + j) % 9 + 1}" for j in range(1, 13))
    + "."
    for i in range(10)
)


@dataclass(frozen=True)
class Trial:
    rule: Rule
    position: str
    present: bool
    inventory: bool

    @property
    def name(self) -> str:
        suffix = "with" if self.present else "without"
        return f"{self.rule.name}-{self.position}-{suffix}"

    def texts(self) -> list[str]:
        padding = BINS if self.inventory else NOTES
        if self.position == "mixed":
            clauses = (
                self.rule.contrast,
                *padding[1:5],
                *((self.rule.fact,) if self.present else ()),
                *padding[5:-2],
                self.rule.other,
            )
            return [" ".join(clauses)]
        split = (0, len(padding) // 2, len(padding))[POSITIONS.index(self.position)]

        def place(sentence: str) -> str:
            return " ".join((*padding[:split], sentence, *padding[split:]))

        rows = [place(self.rule.contrast), self.rule.other]
        if self.present:
            rows.append(place(self.rule.fact))
        return rows

    def markdown(self) -> bytes:
        return "\n\n".join(f"## Instructions\n\n{row}" for row in self.texts()).encode()


def trials() -> Iterator[Trial]:
    for inventory, rules in [(False, PILOT), (True, INVENTORY)]:
        for rule in rules:
            for position in POSITIONS:
                for present in (True, False):
                    yield Trial(rule, position, present, inventory)
    for rule in (*PILOT, *INVENTORY):
        for present in (True, False):
            yield Trial(rule, "mixed", present, rule in INVENTORY)
