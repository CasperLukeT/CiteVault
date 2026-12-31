# From a claim to a source

A reviewer needs to know which rule applied, whether they can inspect it, and whether both figures describe the same thing. These requirements determine the query path.

```mermaid
flowchart LR
    PDF[Handbook PDF] --> Ingest[Extract sections and labeled rows]
    Ingest --> Worker[Publish in one transaction]
    Worker --> DB[(PostgreSQL)]
    UI[Policy workspace] --> API[FastAPI]
    API --> Scope[Read-only snapshot with persona]
    Scope --> DB
    DB --> Search[One ranking per edition]
    Search --> Gate[Check scope and evidence]
    Gate --> UI
    DB --> File[Authorized file bytes]
    File --> View[SHA-256 check and PDF.js]
    View --> UI
```

## 001 · Store small policy files with their metadata

A 40-page, 10 MiB ceiling makes storing bytes in PostgreSQL practical for the example. The database computes a digest and enforces a composite foreign key to the edition. File, history and query endpoints use the same read role. The viewer verifies the bytes before it paints a highlight.

This increases backup size. Larger deployments could use immutable object versions, authorize each download server-side and verify the digest after download.

[Schema](../apps/api/alembic/versions/0001_policies.py) · [Viewer](../apps/web/src/components/pdf-page.tsx)

## 002 · Publish under a family lock

An edition keeps its version number and original bytes. A new draft is invisible to readers. A publisher locks the family, inserts sections and passages, supersedes the active version and activates its successor in one transaction. A partial unique index enforces at most one active edition per family. An older import that finishes late is archived. A failed parse or transaction leaves the previous edition readable. The [worker grants](../apps/api/alembic/versions/0002_immutable_sources.py) permit status changes and prevent in-place updates to the stored file, passage text and highlights.

The API opens a repeatable-read, read-only transaction for both halves of a comparison. It sets the persona and historical scope for that transaction only. Each half gets its own search budget. A highly ranked row from v2 cannot substitute for v1.

[Publication](../apps/api/src/citevault/adapters/db/publication.py) · [Scope](../apps/api/src/citevault/adapters/db/session.py) · [Tests](../apps/api/tests/test_publication.py)

## 003 · Keep the evidence decision explicit

A query selects a scope, retrieves rows and checks them in order. A small typed function makes each branch testable. The current pipeline has no planning loop or autonomous tools.

| Result | What it establishes |
| --- | --- |
| Amounts verified | The selected expense rows carry matching labels and explicit values. For a comparison their categories, currencies and periods agree. |
| Source linked | An excerpt is available for human review. Semantic entailment remains unchecked. |
| Partial evidence | At least one excerpt was found but a two-sided change could not be established. |
| Insufficient evidence | No qualifying excerpt was found in the accessible scope. |

The primary example follows [the earlier row](../data/seed/docs/remote-work-v1.pdf#page=2) and [the later row](../data/seed/docs/remote-work-v2.pdf#page=2). Both are in section 2.1, the first data row after the header. The absolute change is `300 − 500 = −200` and the relative change is `−200 / 500 = −40%`. A zero denominator suppresses the percentage.

[Evidence logic](../apps/api/src/citevault/rag/evidence.py) · [API tests](../apps/api/tests/test_api.py)

## Trust boundaries

- **Demo identity.** Anyone can select any demo persona. The API signs that choice in an HTTP-only cookie and ignores client-supplied role claims. An optional expected-persona header rejects stale tabs. A real deployment would need an identity provider and trusted role assignments.
- **Database.** The owner runs migrations, the worker publishes, and `citevault_app` can read scoped data. Row-level security follows the parent document down to the file, section and passage. The role order is Employee → Manager → HR & Security. An unset scope returns no rows. The server is trusted to set the transaction context. Possession of database credentials is outside the protection offered by this design.
- **Replay.** CI uses a fresh database and a public manifest. Export validates each persona's library, source excerpts and coordinates against the checked-in files. A recorded selection has to match its exact question and version filters. The browser has access to every public recording and example PDF.
- **Input.** The baseline parser targets the numbered Northstar layout. Scans, handwriting and arbitrary external files are outside this parser's contract. The repository contains synthetic data only.

[Back to CiteVault](../README.md)
