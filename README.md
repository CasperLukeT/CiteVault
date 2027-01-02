# CiteVault

**Which limit applies to this receipt?** CiteVault helps employees and reviewers check the policy in force on the purchase date. Change the date on the receipt and follow the result to the exact row in the PDF.

At fictional Northstar Labs, the monthly remote-work limit fell from **$500 to $300 (−40%)** on January 1, 2026. With no prior spending, a **$420** purchase leaves $80 to spare on December 31. One day later, it exceeds the new cap by **$120**.

**[Open the interactive demo](https://casperluket.github.io/CiteVault/)** · [Open the workspace](https://casperluket.github.io/CiteVault/#workspace) · [Watch the 40-second tour](https://casperluket.github.io/CiteVault/watch/) · [Results](https://casperluket.github.io/CiteVault/#results)

[![A $420 receipt clipped to a policy file, stamped $120 over the January limit.](docs/preview.png)](https://casperluket.github.io/CiteVault/)

## Check the evidence

1. Switch the receipt between **Dec 31, 2025** and **Jan 1, 2026**. Choose **Check the original policy**, then **Open PDF** to see how the date selects the monthly cap.
2. Close the PDF and select **Compare both policies**. In the [workspace](https://casperluket.github.io/CiteVault/#workspace), select **$500** and **$300**. Check the highlighted rows on page 2 of [v1](data/seed/docs/remote-work-v1.pdf) and [v2](data/seed/docs/remote-work-v2.pdf).
3. Select **Try a purchase** and switch between the two dates. Open **Why this date?** to see the rule above the table. Then choose **When should I file?** and follow the link to the 30 or 45 calendar days in the PDF. The [estimate](docs/architecture.md#013--use-the-purchase-date-only-when-the-policy-says-to) counts from the next day. Finance confirms the cutoff and eligibility.
4. Close the estimate and select **Remove v1 evidence**. Only the current limit remains. The change and the calculator disappear.
5. Choose **Restricted case** as Employee, then select **Try as HR & Security**. The same question now has a source.

[![The workspace compares both monthly limits and highlights the source row in the January edition.](docs/workspace.png)](https://casperluket.github.io/CiteVault/#workspace)

Open **Answer checks** to compare Gemini’s cited text with the independent calculation. **Retrieval X-Ray** shows how each passage ranked. In version 2 the date rule moved from tenth place to second after reranking. The allowance row ranked first at both stages.

Try **Filing deadlines** for a different decision. Both paragraphs scored too low for generation. The app can still quote the matching instructions side by side. [See the original miss and both citations](https://casperluket.github.io/CiteVault/#results/home-claim-window).

GitHub Pages replays a fixed set of PostgreSQL searches and recorded Gemini responses. Visitors need no key. All sample files, roles and benchmark examples are public. The role switch simulates different views. To test access enforcement or ask a new question, run the API locally.

**Only know the date?** Open **Quick find** (Ctrl+K or ⌘K), type **HR-104** and choose **Search by date**. Select **Dec 31, 2025** and open v1. Click the underlined date in the viewer to try **Jan 1, 2026**. Each edition opens at its own cited row.

[Answer quality](https://casperluket.github.io/CiteVault/#results/answers) · [Engineering decisions](docs/architecture.md) · [Full HD walkthrough with English captions (MP4)](https://casperluket.github.io/CiteVault/watch/walkthrough.mp4)

## Can search find the evidence?

The [study](https://casperluket.github.io/CiteVault/#results) compares the same questions, roles and editions with a budget of four distinct sections. A matching heading alone can miss the relevant row. The largest gain here came from keeping neighboring passages. Compare [all methods](https://casperluket.github.io/CiteVault/#results/methods) or inspect the [cost of reranking more candidates](https://casperluket.github.io/CiteVault/#results/budget).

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
| Base run with a literal expense check | 26/30 | 10/10 |
| Base run + one optional search rewrite | 27/30 | 10/10 |
| Local extraction + policy rules, no answer model | 13/30 | 10/10 |
| Base run + policy rules, no retry | 29/30 | 10/10 |

**29/30 complete answers with no extra model calls.** After inspecting errors, we added [three local checks](docs/architecture.md#015--read-the-conditions-next-to-the-figures). They match a [hotel paraphrase](https://casperluket.github.io/CiteVault/#results/overseas-hotel), cite the [period above a leave table](https://casperluket.github.io/CiteVault/#results/jury-duty) and compare [filing deadlines](https://casperluket.github.io/CiteVault/#results/home-claim-window) across editions. The same saved searches and drafts yielded 3 gains and 0 losses (95% group bootstrap interval +0.0 to +22.6 percentage points). The separate retry experiment recovered the [laptop case](https://casperluket.github.io/CiteVault/#results/lost-laptop).

**34/34** draft references pointed to supplied passages. **32/34** statements passed the content checks. An exact row for a [general allowance](https://casperluket.github.io/CiteVault/#results/coffee-budget) did not establish a separate coffee benefit. The base expense check caught this and the local rules preserved the refusal.

With the same local rules, using Gemini for answers gained 16 complete answers and lost 0 against extraction (95% group bootstrap interval for the paired difference +35.5 to +71.0 percentage points). Allowing one retry required 8 completed rewrites, 4 additional searches, 1 new answer and 1 failed attempt. The base run recorded 30 successful gemini-3.5-flash-lite generations and 1 failed attempt. Successful calls took 1.77 s at p50 and 5.29 s at p95, excluding search and pacing.

This is a synthetic regression set. The category check and shared citation handling changed after we saw errors. A pass requires every labeled phrase and source. That test can miss a good paraphrase or overlook an unrelated extra claim. [Local checks `81abd25cf202`](data/eval/latest_report.json) · [Base run `1298d511db79`](data/eval/study.json) · [Recorded calls](data/fixtures/generations.json) · [Rewrite results](data/eval/rewrite_report.json)

<!-- retrieval-study:end -->

These tables preserve the original comparison. [Two later checks](data/eval/README.md#later-wording-check) left the assisted results unchanged. On the same hybrid searches without generation, a stricter wording check took complete answers from 13/30 to 8/30. Reading table ranges recovered two, bringing the count to 10/30.

Three examples explain the trade-offs.

- [Stolen laptop](https://casperluket.github.io/CiteVault/#results/lost-laptop) shows why a relevant passage still fell below the generation threshold and how a second search helped.
- [Phone ticket](https://casperluket.github.io/CiteVault/#results/phone-ticket) shows a reranker moving the web portal above the relevant phone rule.
- [Jury duty](https://casperluket.github.io/CiteVault/#results/jury-duty) needs both a table row and a separate sentence that defines the period.

The cases are synthetic and small. Free-form accuracy, production risk and business impact require further testing. [Study protocol and limitations](data/eval/README.md)

## Does it work on new questions?

**A laptop locks after five minutes. Does a phone?** In the first run, the local reader quoted the laptop rule for both devices. With Gemini, it cited the rule for the laptop and declined the phone question. [Inspect both decisions](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock).

On the same retrieved passages, complete answers rose from **14/32 to 30/32** and correct refusals from **9/12 to 12/12**. Full-text and hybrid search both found all the required passages. A relevance threshold still blocked two supported answers. [See the misses, timing and controls](data/eval/transfer/README.md).

We [published the questions and scoring code](https://github.com/CasperLukeT/CiteVault/tree/cfe8ce5ef69da2e69ca35296695bc67acf2ebd6c/data/eval/transfer) before measurement. These cases cover new facts in the same fictional handbook. Keep them separate from the regression set above.

**What changed offline?** After seeing the results, we added a wording check. On the same keyword results it caught [all three unsupported answers](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock/updated). It also withheld five correct answers, leaving 9/32 complete. [See a rule split over two sentences](https://casperluket.github.io/CiteVault/#results/transfer/loan-files/updated). The local reader lets you inspect the related passage and edit the question.

**Who approves a $1,000 order?** Both search methods put the wrong row above the right one. Reading the entire table and its two conditions recovered this answer and a leave allowance, bringing the offline result to **11/32 complete and 12/12 correct refusals**. [Try one cent more](https://casperluket.github.io/CiteVault/#results/transfer/small-order/updated), [compare four and five years](https://casperluket.github.io/CiteVault/#results/transfer/long-service/updated) or [inspect the boundary tests](data/eval/intervals/README.md).

## How the answer is built

[![A worker publishes the policy in PostgreSQL. FastAPI scopes both searches to one role and snapshot. CiteVault compares the two rows before linking back to the PDF.](docs/architecture.svg)](docs/architecture.md)

- **Publication** stores the original bytes with their SHA-256 digest. A [background worker](docs/imports.md) extracts sections and labeled table rows, then switches editions in one transaction. Each PDF row keeps its page, bounding box and edition.
- **Retrieval** combines PostgreSQL full-text search and exact pgvector cosine ranks. It scores the first 20 merged candidates with a local cross-encoder, then expands distinct sections. [Long imports](data/eval/passages/README.md) are scored in overlapping parts so the last sentence can affect the ranking. Each edition has its own search budget in the same read-only snapshot under row-level security.
- **Evidence** distinguishes a linked excerpt from a checked amount. The comparison requires matching categories, currencies and periods. Decimal arithmetic computes the change from the retrieved rows.
- **Generation** gives Gemini numbered excerpts and requests structured claims. Each claim needs a source, an exact quote and a statement. Invalid links, altered rows and unsupported numerical values are dropped. A prose paraphrase remains labeled as linked.
- **Inspection** checks the file digest in the browser. PDF.js maps boxes through the page rotation and zoom. Markdown opens as inert text. The Next.js client validates streamed search events against schemas generated from FastAPI.

Guided questions use [recorded embeddings and model outputs](data/fixtures/README.md). A new local question without a recorded vector uses keyword retrieval and the same local reranker. If no recording matches the exact prompt and sources, the app checks a candidate quotation against the wording of the question.

Read the [engineering decisions](docs/architecture.md) for the reasoning behind role restrictions, candidate selection, model use, and the [boundary between the packaged workspace and the public replay](docs/architecture.md#012--package-one-local-origin-with-separate-credentials).

**Can a full result list still miss evidence?** With access to 1% of 13,400 synthetic rows, strict HNSW search returned 25 rows every time and kept **68.3%** of the exact nearest matches. The exact scan was faster for this role. [Change the access filter](https://casperluket.github.io/CiteVault/#results/scale) or [recheck all 2,160 trials](data/eval/scale/README.md).

## Run locally

Use Linux or WSL with Git, Python 3, GNU Make, [Docker Engine 28 or newer](https://docs.docker.com/engine/network/port-publishing/#publishing-ports) and a current Docker Compose plugin. The workspace runs on loopback. Use fictional documents on a trusted machine. Anyone at the keyboard can choose the HR persona.

```sh
git clone https://github.com/CasperLukeT/CiteVault.git
cd CiteVault
make up
```

Open the [local workspace](http://127.0.0.1:3000/#workspace). Ask “How much is the ergonomic equipment limit?” Change the edition above the input to check the previous amount. Choose **HR & Security** to [publish a new policy](docs/imports.md) and see what changes for a manager.

To test [how CiteVault handles an edition mismatch](docs/architecture.md#014--check-which-edition-the-question-requires), select **All current policies** and ask “What was the previous monthly remote-work allowance?” When prompted to choose an earlier edition, click **Reuse question**, select **Remote Work Policy · v1** and submit again to see the $500 row.

The first build downloads the dependencies and pinned [reranker](docs/architecture.md#005--compare-the-cost-of-reranking). It generates local credentials, migrates PostgreSQL and seeds the handbook. All Compose modes run without a provider key. `make stop` keeps the data. Keep the generated `.env` with its volume.

| Command | What you can try |
| --- | --- |
| `make up` | Ask questions and publish text PDFs or Markdown with a background worker. |
| `make browse` | Read and compare policies with uploads disabled and no worker. |
| `make up-layout` | Import PDFs with local CPU layout detection. This adds a larger download and allows the worker 5 GiB of memory. |

Run `make verify-local` to [check access, both PDF files and the missing-source case](scripts/verify_local.py) from a terminal. Run `make stop` before switching modes. See [startup checks, ports and diagnostics](docs/operations.md#start-the-local-workspace) for details.

### Develop and reproduce the study

For the commands below, add Python 3.12, [uv](https://docs.astral.sh/uv/), Node 24.24 and pnpm 11.25. Stop the packaged workspace first. Run `make demo` for the [static replay](http://127.0.0.1:4173/). Press Ctrl+C to stop the preview.

For development against PostgreSQL, run `make setup db seed`, then `make api` and `make web` in separate terminals. Open the [workspace](http://127.0.0.1:3000/#workspace) or the [API docs](http://127.0.0.1:8000/docs). Run `make worker` in another terminal for imports. [Private developer mode](data/fixtures/README.md#private-developer-mode) requires an explicit server setting and permission for each request to an external model.

Try “What was my monthly remote-work allowance on December 31, 2025?” in the local workspace. Choose **By date**, confirm **HR-104** and the day, then review and submit the question. The [edition check](docs/architecture.md#014--check-which-edition-the-question-requires) blocks a stale or inaccessible version before returning any passages.

Run `make mcp-example` to follow both reimbursement rows into their complete policy sections via an [MCP client](docs/mcp.md). The server role is fixed at startup. [Access tests](apps/api/tests/test_access_boundaries.py) follow two restricted facts through SQL, the model inputs, the API, streamed claims and both tools.

Run `make traces` to see recent outcomes and latency. Each local query has a [trace ID](docs/operations.md) for investigating a single result without storing the question or answer.

## Verify the result

```sh
make setup db seed
make contracts lint test
pnpm --dir apps/web exec playwright install --with-deps --only-shell chromium
make replay e2e e2e-api e2e-imports
make evaluate transfer transfer-db interval-study
```

The development workspace uses `citevault`. The benchmark and static export use `citevault_study`, which denies connections from the upload role. Integration tests use `citevault_test` with real PostgreSQL roles and disposable schemas for import tests. Browser checks cover replay, the local app and [publication through the worker](apps/web/e2e/imports.spec.ts). Stop any running preview, API and web servers first. [CI](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) also rebuilds the [fictional corpus](data/seed/), published study and [web contracts](apps/web/src/lib/generated/) and checks for drift before deployment.

Use [the browser checks](docs/operations.md#check-evidence-in-a-browser) to follow every example and run selected scenarios in Firefox and WebKit. From the deployed revision, use `make verify-public` to [check the public files](docs/operations.md#verify-the-published-demo) against the current commit, report and source documents.

Read the [decision record and trust boundaries](docs/architecture.md), the [row security tests](apps/api/tests/test_row_security.py) and the [browser scenarios](apps/web/e2e/policy.spec.ts). The Northstar Labs handbook is original synthetic material released under the [MIT license](data/seed/LICENSE).
