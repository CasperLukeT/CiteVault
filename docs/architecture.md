# From a claim to a source

A reviewer needs to know which rule applied, whether they can inspect it, and whether both figures describe the same thing. These requirements determine the query path.

```mermaid
flowchart LR
    PDF[PDF or Markdown] --> Ingest[Extract sections and labeled rows]
    Vectors[Recorded passage vectors] --> Worker
    Ingest --> Worker[Publish in one transaction]
    Worker --> DB[(PostgreSQL)]
    UI[Policy workspace] --> API[FastAPI]
    API --> Scope[Read-only snapshot with persona]
    Scope --> DB
    DB --> Search[Text and cosine search per edition]
    Search --> Merge[Reciprocal rank fusion]
    Merge --> Rank[Local cross-encoder]
    Rank --> Parent[Expand distinct sections]
    Parent --> Gate[Check scope and evidence]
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

## 004 · Exact vector search on a small library

The corpus has 134 passages. PostgreSQL can compute every permitted cosine distance exactly at this size. This gives a reference ranking without approximate search parameters. A larger deployment would need measurements by corpus size and role selectivity before choosing an index. A filtered nearest-neighbor query that returns too few rows would be especially risky in a two-edition comparison.

Search builds an OR query from PostgreSQL's English lexemes. The text branch ranks by `ts_rank` with normalization 32. The vector branch uses cosine similarity over normalized 768-dimensional vectors in `pgvector`. Ties use a stable family, edition, section and row order. Both searches and the lookup of sibling passages share one transaction. The connection is returned before the local cross-encoder runs.

The demo has recorded question vectors. When the exact model and input key are absent, local search uses the text branch alone. It labels this path in Retrieval X-Ray. It never substitutes the nearest recorded question.

[Retrieval](../apps/api/src/citevault/application/retrieval.py) · [SQL](../apps/api/src/citevault/adapters/db/library.py) · [Vector RLS](../apps/api/alembic/versions/0003_vectors.py)

## 005 · Compare the cost of reranking

Each search contributes at most 25 matches. A passage earns `1 / (60 + rank)` for each list it appears in. The sum determines the top 20 candidates per requested edition. A local MiniLM cross-encoder then reads the question, a short policy header and each passage. The selection step keeps four distinct sections, divided equally between the two editions of a comparison.

The demo runs the full path to make the decisions inspectable. A high score is a relevance signal and cannot certify a fact. The [study](../data/eval/README.md) includes cheaper alternatives. On this corpus, dense retrieval with complete sections ties the full path. I would start with that simpler configuration for a latency-sensitive pilot and retest it on real questions.

`make models` downloads the [pinned FlashRank archive](https://huggingface.co/prithivida/flashrank/tree/858a1ac046a05663a35367eac852d7f76feeefdd) by prithivida, listed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The [installer](../apps/api/src/citevault/adapters/llm/flashrank.py) checks its SHA-256 digest and reads an explicit file list. The weights stay in the local `.models` cache. The repository and public site contain no model weights. The reranker uses a maximum sequence length of 256 for these short rows.

[Candidate cut](../apps/api/src/citevault/rag/fusion.py) · [Selection and diagnostics](../apps/api/src/citevault/rag/inspection.py) · [Candidate loss regression](../apps/api/tests/test_fusion.py)

## 006 · Keep replay and request-time queries on one path

The JSON endpoint, SSE stream and offline exporter all run the same [query pipeline](../apps/api/src/citevault/application/query.py). The server exposes the event union in OpenAPI. The client decodes UTF-8 across HTTP packet boundaries, ignores keepalive comments and checks every frame. A stream needs a trace, a verified result envelope and a terminal event. Interrupted requests offer a retry. The static export omits request-time durations.

Each persona owns a new query cache. Switching personas aborts pending requests and unmounts the previous answer, document and ranking. The browser also checks the declared persona, edition filters, document identities, selected passage IDs, text, page and coordinates before showing a result. The [browser tests](../apps/web/e2e/persona.spec.ts) deliberately delay an HR response until after the switch to Employee.

## Trust boundaries

- **Demo identity.** Anyone can select any demo persona. The API signs that choice in an HTTP-only cookie and ignores client-supplied role claims. An optional expected-persona header rejects stale tabs. A real deployment would need an identity provider and trusted role assignments.
- **Database.** The owner runs migrations, the worker publishes, and `citevault_app` can read scoped data. Row-level security follows the parent document down to the file, section, passage and vector. The role order is Employee → Manager → HR & Security. An unset scope returns no rows. The server is trusted to set the transaction context. Possession of database credentials is outside the protection offered by this design.
- **Replay.** CI uses a fresh database and a public manifest. Export validates each persona's library, source excerpts and coordinates against the checked-in files. A recorded selection has to match its exact question and version filters. The browser has access to every public recording and example PDF.
- **Input.** The baseline parser targets the numbered Northstar layout. Scans, handwriting and arbitrary external files are outside this parser's contract. Markdown displays as plain text with no link or image loading. The supplier attachment illustrates safe rendering. Assessing model behavior requires a separate generation test.

[Back to CiteVault](../README.md)
