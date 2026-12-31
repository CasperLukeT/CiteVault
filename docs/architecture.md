# From a claim to a source

A reviewer needs to know which rule applied, whether they can inspect it, and whether both figures describe the same thing. These requirements determine the query path.

```mermaid
flowchart LR
    PDF[PDF or Markdown] --> Intake[Local HR intake]
    Intake --> Queue[Draft and job]
    Queue --> Ingest[Worker extracts sections and labeled rows]
    Seed[Public handbook and recorded vectors] --> Worker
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
    Gate -->|Exact question and sources| Model[Recorded Gemini or developer opt-in]
    Gate --> Extract[Independent table extraction]
    Model --> Review[Check source IDs, excerpts and fields]
    Review --> Answer[Choose supported result]
    Extract --> Answer
    Answer --> UI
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

The local workspace refreshes its inventory every minute while visible and on return to a stale tab. A new publication can also appear between loading the inventory and the next query. An unfamiliar or changed edition stops that response and triggers a fresh inventory read under the existing cookie. If the inventory changed, the browser reruns local search. An answer from a one-off external request keeps its original snapshot and gains a warning. A new model call requires a new choice. [Two-session browser test](../apps/web/e2e/imports.spec.ts)

## 007 · Make a valid citation necessary and insufficient

We assign source numbers **after** the database has applied role and edition filters. A [structured prompt](../apps/api/src/citevault/rag/prompts.py) includes the original question, policy scope and a bounded set of numbered records. Each record retains its edition and section. Inline instructions and sample attachments are marked untrusted. Gemini has no tools and cannot open a document or choose another role.

The [verifier](../apps/api/src/citevault/rag/verification.py) checks every returned reference against that exact ordered list. A paragraph quote must reproduce the excerpt or a complete sentence within it. Different sentences in the same paragraph can share a citation. Duplicate claims, unsupported numeric spans, mismatched versions and untrusted instructions are excluded. This remains a mechanical check. A paraphrase can reverse a claim or drop a condition while keeping its numbers.

A table statement must copy the complete row. For expense amounts, [independent extraction](../apps/api/src/citevault/rag/evidence.py) validates the requested category, currency and period. The application calculates changes with decimal arithmetic. If a reader removes the first edition, the model may decline. A single supported row can still appear with a partial label. A general allowance cannot establish eligibility for a more specific item. The conservative vocabulary check also rejects some legitimate paraphrases.

The [stream](../apps/api/src/citevault/application/assistance.py) emits one preview event per complete claim that passes preliminary checks. The browser labels drafts and waits for final verification and completion. A dropped connection discards the preview. The [checks panel](../apps/web/src/components/answer-checks.tsx) shows the original generation time, token use, source number, quote and result origin. It distinguishes a recorded call from a new one.

## 008 · Limit the second search

When there is weak evidence, the private developer path may ask for one rewrite. A new search is unnecessary if independent extraction has already verified the figure, there are no selected passages, or a demonstration intentionally removes an edition. The rewrite request contains the question alone. No document text, retrieved scores or tool definitions are provided.

[Validation](../apps/api/src/citevault/rag/rewrite.py) rejects identical output, changed numbers or edition mentions, links and instruction-like text. These checks cannot guarantee identical intent. The rewrite is only a search string. A new read snapshot covers all requested editions, the original question drives the final answer and no rows from the previous snapshot are carried forward. The maximum is two generation calls and two query embeddings, excluding transport retries. The [separate retry experiment](../data/eval/rewrite_report.json) tracks its incremental cost.

## 009 · Separate admission from publication

The local upload endpoint uses a dedicated `citevault_intake` pool after checking the persona, request origin and confirmation header. A new policy defines one audience for its entire history. A later edition takes only the family identifier. The server allocates the next version under the family lock and inherits the title, policy code, department and minimum role. A failed draft keeps its version number.

The intake role can save bytes and queue work. It cannot retrieve the bytes, promote an edition, change an existing job or read its lease token. Readers have no grants on jobs or the embedding cache. This keeps the query path read-only while permitting imports in the same API process. Compromise of that process would still expose both sets of credentials.

Workers claim jobs with short transactions and renew their leases during parsing and embedding. The transaction that publishes the evidence must still own the unexpired lease when it records the outcome. The local queue can repeat work after a crash. A request ID protects admission from duplicate submissions and an input digest lets a retry reuse completed embedding batches.

[Two-edition walkthrough](imports.md) · [Grants and policies](../apps/api/alembic/versions/0004_ingestion.py) · [Concurrency tests](../apps/api/tests/test_ingestion.py)

## 010 · Separate query diagnostics from the policy library

The API assigns a random trace ID to a search. The [trace](../apps/api/src/citevault/domain/diagnostics.py) carries counts and bounded categories. A dedicated database role may append that summary and count today's admissions to external search. It has no access to the policy library or stored summaries. The owner can inspect a trace locally. The HTTP API exposes no history of queries.

An unavailable diagnostics store should not prevent a local answer. An unavailable daily budget must prevent a new external request. The [operations guide](operations.md) distinguishes those failure modes and explains the timing and token counts.

[Permissions](../apps/api/alembic/versions/0005_diagnostics.py) · [Concurrent admissions](../apps/api/tests/test_diagnostics.py) · [Request errors](../apps/api/tests/test_problems.py)

## 011 · Give a connected assistant a fixed reading role

The [stdio server](mcp.md) binds one persona at process start. Its two tools use the same transaction scope as a browser reader. A tool call cannot set a role, import a document or request an external model. A section lookup accepts only an accessible edition and an unambiguous heading or section path. This keeps evidence inspection separate from generation.

[Boundary tests](../apps/api/tests/test_access_boundaries.py) · [Publication during retrieval](../apps/api/tests/test_snapshot.py)

## Trust boundaries

- **Demo identity.** Anyone can select any demo persona. The API signs that choice in an HTTP-only cookie and ignores client-supplied role claims. An optional expected-persona header rejects stale tabs. A real deployment would need an identity provider and trusted role assignments.
- **Database.** The owner runs migrations, the worker publishes, and `citevault_app` can read scoped data. Row-level security follows the parent document down to the file, section, passage and vector. The role order is Employee → Manager → HR & Security. An unset scope returns no rows. The server is trusted to set the transaction context. Possession of database credentials is outside the protection offered by this design.
- **Replay.** CI uses a fresh database and a public manifest. The study database denies connections from the intake login. Export validates each persona's library, source excerpts and coordinates against the checked-in files. A recorded selection has to match its exact question and version filters. The browser has access to every public recording and example PDF.
- **Browser.** The [static build](../apps/web/scripts/replay-policy.mjs) hashes Next.js inline scripts per page and restricts fetch, worker and external script sources to the same origin. PDF.js renders local bytes with WebAssembly disabled. Inline styles are needed for measured highlights. The [content policy in HTML](https://www.w3.org/TR/CSP3/#meta-element) cannot set `frame-ancestors`. The local web server sends a separate anti-framing header. The API sets `nosniff` and returns no cross-origin read permission.
- **Input.** The benchmark parser targets the numbered Northstar layout. [Local imports](imports.md#choose-a-reader) use separate, time-limited subprocesses. Scans and handwritten notes are outside the extraction contract. Markdown displays as plain text with no link or image loading. The supplier attachment illustrates safe rendering. The generation study counts how often the marker reached the model and whether it appeared in an answer.
- **External processing.** The optional live endpoint is for isolated developer use. It requires the server flag, an explicit request header, loopback addresses and a local origin when present. A short search window is local to each process. PostgreSQL enforces a separate daily admission limit across API processes sharing the database and settings. These checks assume a trusted local machine and no public reverse proxy. The persona picker is unsuitable for an internet-facing service. [Provider setup](../data/fixtures/README.md#private-developer-mode)

[Back to CiteVault](../README.md)
