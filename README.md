# CiteVault

**Which reimbursement limit applies today?** Approving a claim from an old handbook can cost more than the current policy allows. CiteVault lets an employee or reviewer follow each figure to the exact row in the right PDF.

At fictional Northstar Labs the monthly remote-work limit fell from **$500 to $300** on January 1, 2026. A claim at the old limit would exceed the new cap by **$200 (40% of the old limit)**. This example measures a policy change. No business savings are assumed.

**[Open the interactive demo](https://casperluket.github.io/CiteVault/)** · [Search results](https://casperluket.github.io/CiteVault/#results) · [Answer quality](https://casperluket.github.io/CiteVault/#results/answers) · [Engineering decisions](docs/architecture.md)

[![CiteVault compares the two monthly limits and highlights the current value in its source table.](docs/preview.png)](https://casperluket.github.io/CiteVault/)

## Try it in 40 seconds

1. Select **$500** and **$300**. Check the highlighted row on page 2 of [v1](data/seed/docs/remote-work-v1.pdf) and [v2](data/seed/docs/remote-work-v2.pdf).
2. Select **Remove v1 evidence**. The second amount stands on its own. Both the percentage and the dollar change disappear.
3. Choose **Restricted case** as Employee, then switch to **HR & Security**. Watch how the answer and source library change.
4. Open **Answer checks** to compare Gemini’s cited text with the independent calculation. **Retrieval X-Ray** shows how each passage ranked.

GitHub Pages replays a fixed set of PostgreSQL searches and recorded Gemini responses. Visitors need no key. All sample files, roles and benchmark examples are public. The role switch simulates different views. To test access enforcement or ask a new question, run the API locally.

## Can search find the evidence?

The [study](https://casperluket.github.io/CiteVault/#results) compares the same questions, roles and editions with a budget of four distinct sections. A matching heading alone can miss the relevant row. The largest gain here came from keeping neighboring passages.

<!-- retrieval-study:start -->

**30 answerable questions** across 24 fact groups. The 10 expected refusals are excluded here. A success requires every labeled passage in the final context.

| Search | One passage per section | Full sections | Mean characters with full sections |
| --- | ---: | ---: | ---: |
| Keyword | 20/30 | 29/30 | 849 |
| Vector | 28/30 | 30/30 | 921 |
| Hybrid | 24/30 | 30/30 | 924 |
| Hybrid + reranker | 27/30 | 30/30 | 927 |

With full sections, reranked hybrid search beat keyword search on **1** question, lost on **0** and tied on **29**. The paired change was +3.3 percentage points (95% group bootstrap interval 0.0 to 10.3).

Reading whole sections increased the mean keyword context from 472 to 849 characters. The standard candidate cut and local reranker took 134 ms at p95 across 120 warm measurements on Windows AMD64. Embedding and generation time are excluded.

Access checks found **0/5** scenarios with forbidden passages in the retrieved sections. [Run `b63623c5746a`](data/eval/retrieval_timings.json) · [Labels](data/eval/golden_dataset.json) · [Raw ranking results](data/eval/retrieval_report.json)

## Did the answer include every required fact?

Reranked hybrid search retrieved every required passage for **30/30** questions. The [answer study](https://casperluket.github.io/CiteVault/#results/answers) then checked which facts and citations reached the reader.

| Answer method | Complete answers | Correct refusals |
| --- | ---: | ---: |
| Extract the first matching passage per edition | 10/30 | 10/10 |
| Gemini with citation, excerpt and value checks | 27/30 | 9/10 |
| Add the expense category check | 26/30 | 10/10 |
| Also allow one search rewrite | 27/30 | 10/10 |

**34/34** draft references pointed to supplied passages. **32/34** statements passed the content checks. An exact row for a [general allowance](https://casperluket.github.io/CiteVault/#results/coffee-budget) did not establish a separate coffee benefit. The category check caught this but also rejected a [valid hotel paraphrase](https://casperluket.github.io/CiteVault/#results/overseas-hotel).

The checked pipeline gained 16 complete answers and lost 0 against extraction (95% group bootstrap interval for the paired difference +35.5 to +71.0 percentage points). Allowing one retry required 8 completed rewrites, 4 additional searches, 1 new answer and 1 failed attempt. The base run recorded 30 successful gemini-3.5-flash-lite generations and 1 failed attempt. Successful calls took 1.77 s at p50 and 5.29 s at p95, excluding search and pacing.

This is a synthetic regression set. The category check and shared citation handling changed after we saw errors. A pass requires every labeled phrase and source. That test can miss a good paraphrase or overlook an unrelated extra claim. [Answer run `1298d511db79`](data/eval/latest_report.json) · [Recorded calls](data/fixtures/generations.json) · [Rewrite results](data/eval/rewrite_report.json)

<!-- retrieval-study:end -->

Three examples explain the trade-offs.

- [Stolen laptop](https://casperluket.github.io/CiteVault/#results/lost-laptop) shows why a relevant passage still fell below the generation threshold and how a second search helped.
- [Phone ticket](https://casperluket.github.io/CiteVault/#results/phone-ticket) shows a reranker moving the web portal above the relevant phone rule.
- [Jury duty](https://casperluket.github.io/CiteVault/#results/jury-duty) needs both a table row and a separate sentence that defines the period.

The cases are synthetic and small. Free-form accuracy, production risk and business impact require further testing. [Study protocol and limitations](data/eval/README.md)

## How the answer is built

- **Publication** stores the original bytes with their SHA-256 digest. A [background worker](docs/imports.md) extracts sections and labeled table rows, then switches editions in one transaction. Each PDF row keeps its page, bounding box and edition.
- **Retrieval** combines PostgreSQL full-text search and exact pgvector cosine ranks. It scores the first 20 merged candidates with a local cross-encoder, then expands distinct sections. Each edition has its own search budget in the same read-only snapshot under row-level security.
- **Evidence** distinguishes a linked excerpt from a checked amount. The comparison requires matching categories, currencies and periods. Decimal arithmetic computes the change from the retrieved rows.
- **Generation** gives Gemini numbered excerpts and requests structured claims. Each claim needs a source, an exact quote and a statement. Invalid links, altered rows and unsupported numerical values are dropped. A prose paraphrase remains labeled as linked.
- **Inspection** checks the file digest in the browser. PDF.js maps boxes through the page rotation and zoom. Markdown opens as inert text. The Next.js client validates streamed search events against schemas generated from FastAPI.

Guided questions use [recorded embeddings and model outputs](data/fixtures/README.md). A new local question without a recorded vector uses keyword retrieval and the same local reranker. When a recording does not match the exact prompt and sources, local extraction can still return a relevant excerpt.

## Run locally

Use a dedicated development machine with Python 3.12, [uv](https://docs.astral.sh/uv/), Node 24.24, pnpm 11.25, Docker Compose v2 and GNU Make. The shell commands below target Linux or WSL. No model key is required.

```sh
git clone https://github.com/CasperLukeT/CiteVault.git
cd CiteVault
make demo
```

Open [the local replay](http://127.0.0.1:4173/). On first run the command generates local credentials, starts PostgreSQL on loopback port 56432, seeds a dedicated database, downloads the pinned [FlashRank model](docs/architecture.md#005--compare-the-cost-of-reranking) and builds the static site. Press Ctrl+C to stop the preview. Use `docker compose stop` to stop PostgreSQL while keeping its data.

For a fresh query against the database, run `make setup db seed`, then `make api` and `make web` in separate terminals. Open [the workspace](http://127.0.0.1:3000/) or [the API docs](http://127.0.0.1:8000/docs). Try “How much is the ergonomic equipment limit?” and use the selector above the input to change editions. The demo persona is selectable by design. Keep this development service local and use fictional data only.

To [publish a new policy](docs/imports.md), start `make worker` in a third terminal and choose **HR & Security**. Try changing a return deadline for managers. Check the citation in the new edition, then switch to Employee and look for the file. The default worker handles text PDFs, simple ruled tables and Markdown. An optional [Docling worker](docs/imports.md#choose-a-reader) handles layout detection on CPU.

For private developer testing, [live generation](data/fixtures/README.md#private-developer-mode) requires an explicit server setting and permission for each request. Keep the public demo keyless.

To try a read-only assistant integration, run `make mcp-example`. An [MCP client](docs/mcp.md) follows both reimbursement rows into their complete policy sections. The server role is fixed at startup. [Access tests](apps/api/tests/test_access_boundaries.py) follow two restricted facts through SQL, the model inputs, the API, streamed claims and both tools.

Run `make traces` to see recent outcomes and latency. Each local query has a [trace ID](docs/operations.md) for investigating a single result without storing the question or answer.

## Verify the result

```sh
make setup db seed
make contracts lint test
pnpm --dir apps/web exec playwright install --with-deps --only-shell chromium
make replay e2e e2e-api e2e-imports
make evaluate
```

The development workspace uses `citevault`. The benchmark and static export use `citevault_study`, which denies connections from the upload role. Integration tests use `citevault_test` with real PostgreSQL roles and disposable schemas for import tests. Browser checks cover replay, the local app and [publication through the worker](apps/web/e2e/imports.spec.ts). Stop any running preview, API and web servers first. [CI](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) also rebuilds the [fictional corpus](data/seed/), published study and [web contracts](apps/web/src/lib/generated/) and checks for drift before deployment.

From the deployed revision, use `make verify-public` to [check the public files](docs/operations.md#verify-the-published-demo) against the current commit, report and source documents.

Read the [decision record and trust boundaries](docs/architecture.md), the [row security tests](apps/api/tests/test_row_security.py) and the [browser scenarios](apps/web/e2e/policy.spec.ts). The Northstar Labs handbook is original synthetic material released under the [MIT license](data/seed/LICENSE).
