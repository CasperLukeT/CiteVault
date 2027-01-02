"""Keep repository links and the study examples a reviewer can open in sync."""

import json
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

from citevault.core.config import ROOT

GUIDES = [ROOT / "README.md", *ROOT.glob("docs/*.md"), *ROOT.glob("data/**/README.md")]
PAGE = "https://casperluket.github.io/CiteVault/"


def headings(path: Path) -> set[str]:
    titles = re.findall(r"^#{1,6} (.+)$", path.read_text(encoding="utf-8"), flags=re.M)
    return {re.sub(r"[^\w -]", "", t.lower()).replace(" ", "-") for t in titles}


def test_every_guide_links_to_existing_files_and_sections() -> None:
    for guide in GUIDES:
        content = guide.read_text(encoding="utf-8")
        for raw in re.findall(r"\]\(([^ )\n]+)\)", content):
            link = urlsplit(raw)
            if link.scheme:
                continue
            target = (guide.parent / unquote(link.path)).resolve() if link.path else guide
            assert target.is_relative_to(ROOT) and target.exists(), (guide, raw)
            if target.suffix == ".md" and link.fragment:
                assert unquote(link.fragment) in headings(target), (guide, raw)


def test_published_case_links_exist_in_both_studies() -> None:
    data = json.loads((ROOT / "data/eval/study.json").read_bytes())
    common = {case["id"] for case in data["cases"]} & {answer["id"] for answer in data["answers"]}
    follow = json.loads((ROOT / "data/eval/transfer/reader.json").read_bytes())
    supported = {row["id"] for row in follow["rows"] if row["requires"]}
    routes = {
        link
        for guide in GUIDES
        for link in re.findall(r"\]\(([^ )\n]+)\)", guide.read_text(encoding="utf-8"))
        if link.startswith(PAGE + "#")
    }
    sections = {
        "receipt",
        "claim/library",
        "claim/report",
        "workspace",
        "results",
        "results/answers",
        "results/budget",
        "results/methods",
        "results/scale",
    }
    experiment = json.loads((ROOT / "data/eval/scale/reader.json").read_bytes())
    settings = {f"results/scale/{r['role']}/{r['method']}" for r in experiment["rows"]}
    assert {PAGE + "#" + section for section in sections} <= routes
    for route in routes:
        fragment = urlsplit(route).fragment
        if fragment == "results/transfer" or fragment in settings:
            continue
        if fragment.startswith("results/transfer/"):
            case, _, reader = fragment.removeprefix("results/transfer/").partition("/")
            assert case in supported and reader in {
                "",
                "local",
                "offline",
                "updated",
                "extraction",
                "assisted",
            }, route
            continue
        if fragment not in sections:
            assert fragment.startswith("results/") and fragment.partition("/")[2] in common, route
