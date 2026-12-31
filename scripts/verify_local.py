"""Follow the two allowance rows and confirm one restricted file through the local HTTP API."""

import argparse
import hashlib
import json
from http.client import HTTPConnection

from pydantic import TypeAdapter

from citevault.domain.search import Answer, Document

SCOPE = {"mode": "compare", "family": "remote-work", "earlier": 1, "later": 2}
QUESTION = "How did the remote work allowance change?"


class Workspace:
    """One local session. Don't follow redirects or use system proxy settings."""

    def __init__(self, port: int):
        self.port = port
        self.cookie = ""

    def call(self, endpoint: str, data: object | None = None, expected: int = 200) -> bytes:
        headers = {"Accept-Encoding": "identity"}
        if self.cookie:
            headers["Cookie"] = self.cookie
        body = None
        if data is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(data).encode()
        connection = HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            connection.request("POST" if body else "GET", "/api/v1/" + endpoint, body, headers)
            response = connection.getresponse()
            if response.status != expected:
                raise SystemExit(
                    f"Expected HTTP {expected}, received {response.status} for {endpoint}."
                )
            if endpoint == "demo/session":
                self.cookie = (response.getheader("Set-Cookie") or "").partition(";")[0]
                if not self.cookie:
                    raise SystemExit("Missing session cookie.")
            return response.read()
        finally:
            connection.close()


def verify(api: Workspace) -> None:
    api.call("health")
    api.call("demo/session", {"persona": "hr_security"})
    catalog = TypeAdapter(list[Document]).validate_json(
        api.call("documents?include_superseded=true")
    )
    sample = next((d for d in catalog if d.family == "case-handling" and d.version == 1), None)
    if not sample:
        raise SystemExit("HR cannot open the sample policy. Check the setup job.")
    endpoint = f"documents/{sample.id}/file"
    if hashlib.sha256(api.call(endpoint)).hexdigest() != sample.file_sha256:
        raise SystemExit("The HR sample does not match the library digest.")
    api.call("demo/session", {"persona": "employee"})
    api.call(endpoint, expected=404)
    print("Access check passed. The same file opens for HR and returns 404 for Employee.")

    question = {"question": QUESTION, "scope": SCOPE}
    result = Answer.model_validate_json(api.call("query", question))
    if result.status != "verified" or len(result.evidence) != 2 or not result.difference:
        raise SystemExit("Expected a verified change with two sources.")
    for version, evidence, amount in zip((1, 2), result.evidence, (500, 300), strict=True):
        source = evidence.source
        doc = source.document
        if (
            doc.family != SCOPE["family"]
            or doc.version != version
            or source.page != 2
            or source.bounds is None
            or evidence.amount is None
            or evidence.amount.currency != "USD"
            or evidence.amount.value != amount
            or evidence.amount.period != "Per month"
        ):
            raise SystemExit(f"Unexpected allowance row in v{version}.")
        file = api.call(f"documents/{doc.id}/file")
        if not file.startswith(b"%PDF-") or hashlib.sha256(file).hexdigest() != doc.file_sha256:
            raise SystemExit(f"Source bytes differ from the v{version} record.")
        print(f"v{version}, page {source.page}   USD {amount} per month   PDF digest matches")
    if result.difference.change != -200 or result.difference.percent != -40:
        raise SystemExit("Incorrect allowance change.")
    partial = Answer.model_validate_json(
        api.call("query", {**question, "omit_earlier_evidence": True})
    )
    if (
        partial.status != "partial"
        or partial.difference is not None
        or len(partial.evidence) != 1
        or partial.evidence[0].source.document.id != result.evidence[1].source.document.id
    ):
        raise SystemExit("Expected the difference to be withheld after removing one row.")
    print("USD 200 less per month (40%). Without the first row the difference is withheld.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8080, help="Local web or API port")
    try:
        verify(Workspace(parser.parse_args().port))
    except OSError as exc:
        raise SystemExit(
            "Cannot reach the local service. Check the port and service health."
        ) from exc
