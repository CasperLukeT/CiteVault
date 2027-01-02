# From a claim to a source

A reviewer needs to know which rule applied, whether they can inspect it, and whether both figures describe the same thing. These requirements determine the query path.

```mermaid
flowchart TB
    Request[Question, signed persona and edition scope] --> Scope[Open one read-only snapshot]
    Scope --> Text[PostgreSQL full-text search]
    Scope --> Vector[pgvector cosine search when available]
    Text --> Merge[Merge by rank within each edition]
    Vector --> Merge
    Merge --> Rank[Local reranker and section expansion]
    Rank --> Gate{Check evidence and scope}
    Gate -->|Insufficient| Hold[Withhold unsupported claims]
    Gate -->|Table rows| Extract[Compare categories, currencies and periods]
    Gate -->|Numbered passages| Model[Recorded Gemini or developer opt-in]
    Model --> Review[Validate references, quotes and fields]
    Hold --> Answer[Return result and evidence]
    Extract --> Answer
    Review --> Answer
    Answer -->|Open a citation| File[Authorize the file under the current role]
    File --> View[Verify bytes and show the matched passage]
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

A query selects a scope, retrieves rows and checks them in order. The only possible loop is [one optional second search](#008--limit-the-second-search). A typed Python pipeline makes the order and call budget visible in [one place](../apps/api/src/citevault/application/query.py). LangGraph would bring another state representation to maintain. I would reconsider it if the workflow needed resumable human approvals or branching tasks across sessions.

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

The demo has recorded question vectors. When the exact model and input key are absent, local search uses the text branch alone. It labels this path in How we searched. It never substitutes the nearest recorded question.

[Retrieval](../apps/api/src/citevault/application/retrieval.py) · [SQL](../apps/api/src/citevault/adapters/db/library.py) · [Vector RLS](../apps/api/alembic/versions/0003_vectors.py)

**Why keep exact cosine search?** In a [separate index experiment](../data/eval/scale/README.md), a reader could access 134 of 13,400 synthetic vectors. The exact scan returned all 25 nearest rows at a median of 3.20 ms. HNSW with strict iteration and a search list of 40 filled every list in 9.43 ms but recovered only 68.3% of the exact neighbors. The [same query with wider access](https://casperluket.github.io/CiteVault/#results/scale/manager/strict_40) favored the index on time. The experiment creates a temporary graph in the test database. It leaves the application schema unchanged.

## 005 · Compare the cost of reranking

Each search contributes at most 25 matches. A passage earns `1 / (60 + rank)` for each list it appears in. The sum determines the top 20 candidates per requested edition. A local MiniLM cross-encoder then reads the question, a short policy header and each passage. The selection step keeps four distinct sections, divided equally between the two editions of a comparison.

The demo runs the full path to make the decisions inspectable. A high score is a relevance signal and cannot certify a fact. The [study](../data/eval/README.md) includes cheaper alternatives. On this corpus, dense retrieval with complete sections ties the full path. I would start with that simpler configuration for a latency-sensitive pilot and retest it on real questions.

`make models` downloads the [pinned FlashRank archive](https://huggingface.co/prithivida/flashrank/tree/858a1ac046a05663a35367eac852d7f76feeefdd) by prithivida, listed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The [installer](../apps/api/src/citevault/adapters/llm/flashrank.py) checks its SHA-256 digest and reads an explicit file list. The weights stay in the local `.models` cache or the locally built API image. The repository and public site contain no model weights. The reranker accepts a question and labeled passage in 256 tokens.

### When an imported paragraph does not fit

The [window scorer](../apps/api/src/citevault/adapters/llm/windows.py) counts tokens on a copy of the pinned tokenizer with truncation and padding disabled. If every pair fits, it delegates to the original scorer unchanged. Otherwise it keeps each short passage intact and scores the longer ones in overlapping parts. The default width is 120 body tokens with 40 in common. A long header or question can shrink both numbers. Each substring is tokenized again with the question and label. This catches changes at word boundaries. Up to 20 pairs enter one inference batch.

The highest part score represents its passage. How we searched shows which part won with offsets into the original text. The application still sends whole selected passages through evidence checks. It cites the original PDF box or Markdown range. If a label would leave fewer than 64 body tokens it is omitted from scoring and flagged in the trace. If the question alone would leave fewer than 64 after special tokens, search stops before embedding. A too-long rewrite is discarded. The [import experiment](../data/eval/passages/README.md) measures the additional work and compares PostgreSQL order and a 512-token limit.

[Candidate cut](../apps/api/src/citevault/rag/fusion.py) · [Selection and diagnostics](../apps/api/src/citevault/rag/inspection.py) · [Candidate loss regression](../apps/api/tests/test_fusion.py)

## 006 · Keep replay and request-time queries on one path

The JSON endpoint, SSE stream and offline exporter all run the same [query pipeline](../apps/api/src/citevault/application/query.py). The server exposes the event union in OpenAPI. The client decodes UTF-8 across HTTP packet boundaries, ignores keepalive comments and checks every frame. A stream needs a trace, a verified result envelope and a terminal event. Interrupted requests offer a retry. The static export omits request-time durations.

Each persona owns a new query cache. Switching personas aborts pending requests and unmounts the previous answer, document and ranking. The browser also checks the declared persona, edition filters, document identities, selected passage IDs, text, page and coordinates before showing a result. The [browser tests](../apps/web/e2e/persona.spec.ts) deliberately delay an HR response until after the switch to Employee.

The local workspace refreshes its inventory every minute while visible and on return to a stale tab. A new publication can also appear between loading the inventory and the next query. An unfamiliar or changed edition stops that response and triggers a fresh inventory read under the existing cookie. If the inventory changed, the browser reruns local search. An answer from a one-off external request keeps its original snapshot and gains a warning. A new model call requires a new choice. [Two-session browser test](../apps/web/e2e/imports.spec.ts)

## 007 · Make a valid citation necessary and insufficient

We assign source numbers **after** the database has applied role and edition filters. A [structured prompt](../apps/api/src/citevault/rag/prompts.py) includes the original question, policy scope and a bounded set of numbered records. Each record retains its edition and section. Inline instructions and sample attachments are marked untrusted. Gemini has no tools and cannot open a document or choose another role.

The [verifier](../apps/api/src/citevault/rag/verification.py) checks every returned reference against that exact ordered list. A paragraph quote must reproduce the excerpt or a complete sentence within it. Different sentences in the same paragraph can share a citation. Duplicate claims, unsupported numeric spans, mismatched versions and untrusted instructions are excluded. This remains a mechanical check. A paraphrase can reverse a claim or drop a condition while keeping its numbers.

A table statement must copy the complete row. For expense amounts, [independent extraction](../apps/api/src/citevault/rag/evidence.py) validates the requested category, currency and period. The application calculates changes with decimal arithmetic. If a reader removes the first edition, the model may decline. A single supported row can still appear with a partial label. A general allowance cannot establish eligibility for a more specific item. The conservative vocabulary check also rejects some legitimate paraphrases.

If no generation is available, the fallback can quote a paragraph or table row. A [wording check](../apps/api/src/citevault/rag/extract_scope.py) looks for each clause’s subject, qualifiers and quantities within a sentence or row and its headings. Each question clause must pass. Word matches cannot establish that the rule applies. It allows common inflections and two narrow patterns for cost questions. For short questions like “Does Finance submit…?” it checks word order. For duration questions it looks for the action and a time expression in the same sentence. In two consecutive instructions such as “Request a projector. Return it within two days.” it can carry the item name into the second sentence. It cannot carry over the first deadline. Calculations, structured policy rules and model responses have their own checks.

For a long local quotation with a single matching sentence, the interface can point to it above the complete citation. The browser checks that the sentence occurs exactly once in the original text. Several matching sentences or recognized exception phrases keep the paragraph expanded. Other conditions can still matter.

A mismatch withholds the answer. The stream can identify one related passage already present in the selected context and up to three unmatched terms from the question. The browser checks that relationship before offering **Related passage** and **Edit question**. Neither the terms nor the passage text go into the diagnostic table. The user can reach the source without giving the passage citation status. This conservative check can still accept reversed relationships and miss valid paraphrases or numerical ranges. The [offline recheck](../data/eval/transfer/README.md#offline-recheck) measures that trade-off.

The [stream](../apps/api/src/citevault/application/assistance.py) emits one preview event per complete claim that passes preliminary checks. The browser labels drafts and waits for final verification and completion. A dropped connection discards the preview. The [checks panel](../apps/web/src/components/answer-checks.tsx) shows the original generation time, token use, source number, quote and result origin. It distinguishes a recorded call from a new one.

## 008 · Limit the second search

When there is weak evidence, the private developer path may ask for one rewrite. A new search is unnecessary if independent extraction has already verified the figure, [a local rule](#015--read-the-conditions-next-to-the-figures) resolves the question, there are no selected passages, or a demonstration intentionally removes an edition. The rewrite request contains the question alone. No document text, retrieved scores or tool definitions are provided.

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

## 012 · Package one local origin with separate credentials

The [web build](../docker/web.Dockerfile) exports the interface and public study with no role fixtures. It uses the same API client as development. [Nginx](../docker/nginx.conf) serves it alongside `/api/v1/` and [streams the response](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_buffering) without buffering. Web and API share a [network namespace](https://docs.docker.com/compose/how-tos/networking/#change-the-network-mode). Uvicorn listens only on that namespace's loopback. Keep the published web and database ports on host loopback.

The [Compose configuration](../compose.yaml) waits for PostgreSQL, runs the setup job to completion, then starts the application. This is the only service with all the credentials. Web holds none. The API can read the library and append diagnostics. A separate [imports configuration](../compose.imports.yaml) also gives the API draft intake rights. Only the worker gets the publication password at runtime. The [build context](../.dockerignore) excludes `.env`, uploads and local caches. Images use a [non-editable install](https://docs.astral.sh/uv/guides/integration/docker/#non-editable-installs) so a parser can start in a clean working directory. The larger CPU layout image is optional.

Workers publish a readiness timestamp on a temporary filesystem after queue checks and lease renewals. The API loads the local model before serving. Its [readiness probe](../apps/api/src/citevault/adapters/db/session.py) checks the reader identity, effective grants and [active row security](https://www.postgresql.org/docs/17/functions-info.html) for five relations. Every read transaction repeats that check in the statement that sets the persona. The probe catches configuration drift. Correct filtering still depends on the policies themselves, covered by [role tests](../apps/api/tests/test_row_security.py).

[Startup order](https://docs.docker.com/compose/how-tos/startup-order/) · [Effective configuration checks](../scripts/check_stack.py) · [Reading with changed grants](../apps/api/tests/test_readiness.py) · [Browser tests](../apps/web/e2e/stack.spec.ts)

## 013 · Use the purchase date only when the policy says to

The two highlighted rows establish the amounts, currency and period. Neither row tells Finance which date to use. For the guided allowance question, expanding the retrieved section adds a sentence to each edition that explicitly ties the limit to the purchase date. **Try a purchase** lets a reader inspect both the row and this paragraph.

The [calculation](../apps/web/src/lib/allowance.ts) applies a reviewed rule to the two HR-104 editions. It needs the complete verified comparison and a matching paragraph from the same section of each PDF. A matching passage outside the selected context is insufficient. New wording, a superseded second edition or an additional edition disables the calculator pending review. The date shortcuts use the actual effective date and the previous calendar day.

The browser keeps purchase entries in memory, separately by month for prior spending. It compares calendar dates through today's local date and allocates integer cents. For example, with $50 already used under the $300 limit, only $250 of a $420 purchase fits and $170 exceeds the cap. This simulation assumes an approved remote employee. It cannot determine eligibility, check receipts, submit a claim or measure savings.

**When should I file?** runs a separate, fixed comparison against the same two editions. In the public replay the result is in the persona bundle. In local mode only the policy question and scope go to the server. No purchase values or dates are sent. The [browser checks](../apps/web/src/lib/policy-rules.ts) require matching file identities, source text and units. If the two filings cannot be reconciled, the cap check still works.

The documents say “within” a number of calendar days of purchase. They do not define day one or a transition rule for open claims. The estimate uses the edition in force at purchase and treats the next calendar day as day one. December 31, 2025 plus 30 days is January 30, 2026. January 1 plus 45 days is February 15. The calculator makes no weekend adjustment. Finance must confirm the actual cutoff.

In the local workspace, each comparison keeps both selected file IDs while a question is being composed. Publication can change the list of available editions. It cannot silently retarget a comparison. The browser flags historical results, links to the current file and clears pending provider consent when the inventory changes.

[Selected context](../apps/api/tests/test_export.py) · [Calculation tests](../apps/web/src/lib/allowance.test.ts) · [PDF coordinates](../apps/web/e2e/expense.spec.ts) · [Publication with an open estimate](../apps/web/e2e/publication.spec.ts)

## 014 · Check which edition the question requires

“What was the previous monthly remote-work allowance?” can bring back a perfectly legible $300 row from the current policy. Verifying the currency and figure alone would give the reader the wrong limit. CiteVault asks the reader to choose an earlier edition. A question about how the amount changed requires a pair.

The [edition checks](../apps/api/src/citevault/rag/edition_scope.py) catch explicit version numbers outside the selection and common English references to past, present and changed rules. With external processing enabled, the server checks the visible edition status for relative questions before reserving a request or sharing text. Both extraction and prompt preparation check the retrieved documents. **Reuse question** restores the text and focuses the edition picker. It clears permission to send that question to the model.

“Previous” can refer to any selected superseded edition in a longer history. A date might describe a receipt, a deadline or the policy itself. The API asks for a separate choice when it recognizes a calendar reference in the question. The local form can move a trailing “on December 31, 2025” or “as of 2025-12-31” into the date picker for review. It leaves ambiguous numeric dates for manual entry. The check is a narrow English-language safeguard and can miss other formats. Only the [guided purchase calculation](#013--use-the-purchase-date-only-when-the-policy-says-to) decides which date on a receipt is relevant.

### What a dated search means

The visible record of effective dates determines which published policy applies. A file covers its first day through the day before the next edition. A same-day correction takes precedence by version number. Older files remain available by number for audit. Failed drafts, skipped numbers and late imports that never became active create no gap. The latest policy runs through today in UTC. Before the first edition or after today, the search stops. This model assumes continuous coverage. It has no separate expiry dates or timestamped record of what readers could see before a backdated publication.

The browser sends a [date and an explicit edition](operations.md#check-a-policy-on-a-specific-day). The API [reads the visible history](../apps/api/src/citevault/application/edition_check.py) under row security. It checks the choice before live admission, before retrieval, after each ranking pass and after an optional rewrite. The edition number pins an immutable file. When a publication changes which file covers that day before the final check, the server discards the results. A publication after the last read can still change the answer for a new search. The local browser refreshes the library and rechecks local queries. External processing requires fresh permission.

The [database test](../apps/api/tests/test_policy_dates.py) publishes a same-day v3 in three separate runs, during retrieval, ranking and query rewriting. The last case confirms that the model receives no passages when the file changes during a rewrite. The [browser test](../apps/web/e2e/publication.spec.ts) changes a policy while an employee has an estimate open in one tab and a dated answer in another. GitHub Pages checks dates within its fixed public catalog only.

[Matching and conflicting scopes](../apps/api/tests/test_edition_scope.py) · [Provider admission](../apps/api/tests/test_live.py) · [Correction in the browser](../apps/web/e2e/policy.spec.ts)

## 015 · Read the conditions next to the figures

The first answer run missed facts even though every labeled passage was present. A [small set of local checks](../apps/api/src/citevault/rag/policy_evidence.py) can use selected, role-visible passages without a second model call. The same check runs after a recorded answer, a live draft or local extraction. The draft's original rejections, source links and cost remain inspectable.

| Question | Required evidence | Reason to withhold the result |
| --- | --- | --- |
| How much for an overseas hotel? | One bounded row for international lodging with a nightly cap. A short vocabulary covers the type of stay and geography. | A different currency or period, unclear geography or an extra item like breakfast. A cap alone cannot establish eligibility. |
| How much paid leave per event? | The named absence row and the introductory sentence that specifies its period, in the same section and edition. Each gets a citation. | Missing or conflicting periods, or a request to convert a daily allowance into hours or an annual total. |
| Did the filing deadline change? | The requested subject, the same filing section and one matching sentence per edition. Only the integer may differ. | Missing edition, ambiguous sentence, changed time unit, trigger or recipient. Both results stay labeled as linked text. |

These are narrow English patterns with no access to the evaluation labels. Relevance still gates generation. Weak search results cannot enter the model prompt through this path. When the rules do not recognize a request the normal evidence checks still apply. The test corpus is synthetic, and other writing styles or unmodeled exceptions can defeat the assumptions.

[Contrast tests](../apps/api/tests/test_policy_evidence.py) · [Keyword-only queries against PostgreSQL](../apps/api/tests/test_policy_paths.py) · [Generation boundary](../apps/api/tests/test_live.py) · [Answer experiment](../data/eval/README.md#controls)

## 016 · Check the row against the question

The top search result for an order of exactly USD 1,000 pointed to the band for orders **over** USD 1,000. A genuine citation can support the wrong decision. The [range check](../apps/api/src/citevault/rag/interval_evidence.py) works on the passages already selected for the reader, without fetching a missing row or consulting the test labels.

1. [Recognize one value](../apps/api/src/citevault/rag/intervals.py) in a narrow English question. Purchase totals use integer cents. Continuous service uses completed years. Extra precision, alternative amounts and unsupported conditions prevent a lookup.
2. Read every range from one table. Require consecutive row numbers, the same page and edition, bounds for each highlight, a known heading, the instruction above the table and the scope paragraph. Check that the ranges cover the domain exactly once. Internally, the first approval band ends just before 100,001 cents. The last leave band starts at five years.
3. Check each proposed table row against the question before previewing it or accepting a final draft. A question naming a whole band can quote that exact label. An individual amount needs a matching interval. This check can reject a row. It does not force the model to supply a complete answer.
4. With generation off, a successful lookup returns the matching row and both conditions as three separate citations. The [browser](../apps/web/src/lib/table-intervals.ts) reconstructs the inclusive endpoints and checks the value, answer and citations. In the public report, changing the example uses the stored rows locally. The original question and score stay fixed.

The two supported layouts belong to the fictional handbook. Cutoffs and cell values come from the passages. The instruction and scope text must match reviewed wording. A missing row, changed clause or split table can therefore cost a valid answer. No calculation prorates leave or decides whether related purchases should be combined. See the [boundary study](../data/eval/intervals/README.md) and [tests with changed cutoffs](../apps/api/tests/test_intervals.py).

## 017 · Separate policy lookup from expense arithmetic

An employee can buy an item under one edition and file under another. Selecting one edition for the entire question silently changes the answer. The [claim desk](../data/claims/README.md) follows the buying guide, retrieves the date rule for that budget, then fetches each applicable clause. Money stays in integer cents. The approval threshold applies to the price before any deduction. An unknown item, conflicting match or missing instruction blocks the calculation.

This collection is separate from the saved model comparisons. The public path can verify an employee expense under the supported clause format without a model call. The older approval matrix in the RAG workspace covers purchase commitments. It does not set the expense claim signature rules.

[Library searches](../apps/web/src/lib/claims/archive.ts) rank paragraphs from all published editions. A recognized item and topic also link directly to the applicable budget in each issue. Open a file to check the actual text. The highlighted paragraph comes from a page in the indexed PDF. Missing or changed bytes disable the overlay.

The [local reader](../apps/web/src/lib/claims/local-pdf.ts) accepts user-selected text PDFs in memory. It groups adjacent lines, ranks the passages and narrows a hit to the shortest run of matching lines before highlighting. It never submits file bytes, filenames or search terms to the API. Closing the reader drops its file references. Scans, unusual reading orders and tables with split text can require manual review.

## Trust boundaries

- **Demo identity.** Anyone can select any demo persona. The API signs that choice in an HTTP-only cookie and ignores client-supplied role claims. An optional expected-persona header rejects stale tabs. A real deployment would need an identity provider and trusted role assignments.
- **Database.** The owner runs migrations, the worker publishes, and `citevault_app` can read scoped data. Row-level security follows the parent document down to the file, section, passage and vector. The role order is Employee → Manager → HR & Security. An unset scope returns no rows. The server is trusted to set the transaction context. Possession of database credentials is outside the protection offered by this design.
- **Replay.** CI uses a fresh database and a public manifest. The study database denies connections from the intake login. Export validates each persona's library, source excerpts and coordinates against the checked-in files. A recorded selection has to match its exact question and version filters. The browser has access to every public recording and example PDF.
- **Browser.** The [static build](../apps/web/scripts/replay-policy.mjs) hashes Next.js inline scripts per page and restricts fetch, worker and external script sources to the same origin. PDF.js renders local bytes with WebAssembly disabled. Inline styles are needed for measured highlights. The [content policy in HTML](https://www.w3.org/TR/CSP3/#meta-element) cannot set `frame-ancestors`. The local web server sends a separate anti-framing header. The API sets `nosniff` and returns no cross-origin read permission.
- **Input.** The benchmark parser targets the numbered Northstar layout. [Local imports](imports.md#choose-a-reader) use separate, time-limited subprocesses. Scans and handwritten notes are outside the extraction contract. Markdown displays as plain text with no link or image loading. The supplier attachment illustrates safe rendering. The generation study counts how often the marker reached the model and whether it appeared in an answer.
- **External processing.** The optional live endpoint is for isolated developer use. It requires the server flag, an explicit request header, loopback addresses and a local origin when present. A short search window is local to each process. PostgreSQL enforces a separate daily admission limit across API processes sharing the database and settings. These checks assume a trusted local machine and no public reverse proxy. The persona picker is unsuitable for an internet-facing service. [Provider setup](../data/fixtures/README.md#private-developer-mode)

[Back to CiteVault](../README.md)
