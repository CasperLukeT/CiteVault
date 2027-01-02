# CiteVault

**Can I claim all $420?** An employee bought a monitor in December, received the invoice in January and filed four weeks after purchase. CiteVault checks the expense against seven policies and opens each answer on the original PDF page.

**$380 fits the budget.** The purchase date sets a $500 limit, with $120 already used. Filing was on time. The January signing rules still require both a manager and a finance lead. The company and policies are fictional.

**[Try the claim](https://casperluket.github.io/CiteVault/)** · [Search 24 PDFs or your own files](https://casperluket.github.io/CiteVault/#claim/library) · [Inspect all 30 checks](https://casperluket.github.io/CiteVault/#claim/report) · [Explore the RAG workspace](https://casperluket.github.io/CiteVault/#workspace)

[![A $420 monitor purchase on a year-end claim. The expense file shows $380 available, $40 over and a link to seven sources.](docs/preview.png)](https://casperluket.github.io/CiteVault/)

## Try it in a minute

1. **Show 7 sources.** Open **How much fits?** to see where $500 comes from. **Who needs to sign?** points to a different manual and year. The invoice alone cannot answer either question.
2. **Try a signed exception.** The extra $70 and six days leave $30 after the purchase and move the deadline to February 4. Set a required PDF aside in the sources window and see why the amount disappears.
3. **Edit claim.** Browse 120 items or start from a written question. Try an online course, a late filing or a company-issued item. **Quick check** keeps the [simple two-date example](https://casperluket.github.io/CiteVault/#receipt) available.

## What changes when a claim crosses editions?

[Thirty hand-checked examples](https://casperluket.github.io/CiteVault/#claim/report) compare two ways to choose PDFs. Using the filing date for every lookup matched **16/30** expected outcomes. Reading each policy’s date instructions matched **30/30**. The inputs and arithmetic stayed fixed. The examples deliberately stress year boundaries and were used in development. This measures a narrow set of rules, with no inference about real-world accuracy or reimbursements.

The [24 manuals](data/claims/README.md) span **228 pages**. The browser searches the extracted paragraphs, reads clauses written in a defined format and calculates in cents. A [separate test with 2,256 pages](data/claims/README.md#try-longer-manuals) replaces the monitor with a scanner and changes the policies. It checks all eight citations, including a signed exception on page 105.

**Bring your own text PDFs.** In [Search PDFs](https://casperluket.github.io/CiteVault/#claim/library), choose **Search your PDFs**. Keyword matching and page previews run in this tab. The files are kept separate from the expense calculation. For full-text and vector retrieval, role checks and document publication, [run the workspace locally](#run-locally).

## Explore the RAG workspace

[Watch the 40-second tour](https://casperluket.github.io/CiteVault/watch/) · [Open the search and answer study](https://casperluket.github.io/CiteVault/#results)

In the [workspace](https://casperluket.github.io/CiteVault/#workspace), **Quick guide** gives you a different task in each folder. On a phone, the menu at the top left lists all eight questions.

[![The policy workspace compares the monthly limits. A guide explains how to open the matching PDF row.](docs/workspace.png)](https://casperluket.github.io/CiteVault/#workspace)

**What runs here?** The public workspace replays saved searches and responses from a separate fictional handbook. The earlier studies below use that handbook. The expense checker and PDF search run in the browser without a model key. You can switch roles, inspect citations and change purchase amounts without a key. All the examples are public. To run a new RAG query, publish a document or test database access controls, [run CiteVault locally](#run-locally).

<details>
<summary>Four more things to try in the workspace</summary>

- **Check a filing date.** In **Try a purchase**, choose **Why this date?** to see the rule above the table. Open **When should I file?** to follow the 30 or 45 calendar days back to the policy. The [estimate](docs/architecture.md#013--use-the-purchase-date-only-when-the-policy-says-to) starts counting the next day. Finance confirms the cutoff and eligibility.
- **Find a policy by date.** Open **Quick find** (Ctrl+K or ⌘K), type **HR-104** and choose **Search by date**. Open the version for December 31, 2025. Select the underlined date in the viewer and try January 1, 2026. Compare page 2 of [v1](data/seed/docs/remote-work-v1.pdf) and [v2](data/seed/docs/remote-work-v2.pdf).
- **Check access.** Open **Restricted case** as Employee, then select **Try as HR & Security**. The second role can cite a policy that the first role cannot read.
- **Follow the calculation.** Open **Check the answer** to compare Gemini’s cited text with the independent arithmetic. **How we searched** shows how each passage ranked. In version 2, the purchase date rule moved from tenth to second after the second check. The allowance row ranked first both times.

</details>

## Can CiteVault find the whole rule?

Sometimes the missing fact is one sentence away. The [jury duty table](https://casperluket.github.io/CiteVault/#results/jury-duty) gives employees **10 working days**. Only the line above it says **per event**. Select **Include full sections** to see the difference.

We wrote 40 questions about the fictional handbook. The policies could answer 30. For the other 10, the right response was to decline.

| What we tested | What changed | What it means |
| --- | --- | --- |
| [Finding the evidence](https://casperluket.github.io/CiteVault/#results) | **20 → 29 of 30** | The same keyword search found every required passage more often when it kept the whole section. |
| [Writing the answer](https://casperluket.github.io/CiteVault/#results/answers) | **26 → 29 of 30** | A search using both keywords and meaning found all the sources. Three checks added after reviewing mistakes recovered missing facts and citations in the same saved answers. |
| [Knowing when to stop](https://casperluket.github.io/CiteVault/#results/coffee-budget) | **10 of 10** | The checked system declined all ten unsupported requests. A general allowance alone doesn’t establish a coffee benefit. |

The two 29s measure different things. A search can find a rule that the final answer leaves out. The checks were developed using these examples, so we also tested [44 new questions](#does-it-work-on-new-questions).

Compare [all seven searches](https://casperluket.github.io/CiteVault/#results/methods) or [see how much time a longer search took](https://casperluket.github.io/CiteVault/#results/budget).

<details>
<summary>Full results, costs and scoring rules for the first 40 questions</summary>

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

</details>

## Does it work on new questions?

**A laptop locks after five minutes. Does a phone?** In the first test, CiteVault’s built-in checks quoted the laptop rule for both devices. With Gemini, CiteVault cited the rule for the laptop and declined the phone question. [Inspect both decisions](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock).

Of the 44 new questions, 32 had an answer and 12 tested when to decline. Given the same passages, adding Gemini took complete answers from **14/32 to 30/32** and correct refusals from **9/12 to 12/12**. Both searches found the required passages. CiteVault still missed two answers because the matches scored too low. [See the misses, timing and controls](data/eval/transfer/README.md).

We [published the questions and scoring code](https://github.com/CasperLukeT/CiteVault/tree/cfe8ce5ef69da2e69ca35296695bc67acf2ebd6c/data/eval/transfer) before measurement. These cases cover new facts in the same fictional handbook. Keep them separate from the regression set above.

<details>
<summary>What improved offline, and which questions got harder?</summary>

**What changed offline?** After seeing the results, we added a wording check. On the same keyword results it caught [all three unsupported answers](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock/updated). It also withheld five correct answers, leaving 9/32 complete. [See a rule split over two sentences](https://casperluket.github.io/CiteVault/#results/transfer/loan-files/updated). The local reader lets you inspect the related passage and edit the question.

**Who approves a $1,000 order?** Both search methods put the wrong row above the right one. Reading the entire table and its two conditions recovered this answer and a leave allowance, bringing the offline result to **11/32 complete and 12/12 correct refusals**. [Try one cent more](https://casperluket.github.io/CiteVault/#results/transfer/small-order/updated), [compare four and five years](https://casperluket.github.io/CiteVault/#results/transfer/long-service/updated) or [inspect the boundary tests](data/eval/intervals/README.md).

</details>

## How the answer is built

CiteVault uses retrieval-augmented generation (RAG). The Python API searches only the policy versions available to the selected role. It can quote the source, calculate a change directly from table rows or check a draft from Gemini. The React viewer opens the cited PDF row or Markdown section.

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

Use Linux or WSL with Git, Python 3, GNU Make, [Docker Engine 28 or newer](https://docs.docker.com/engine/network/port-publishing/#publishing-ports) and a current Docker Compose plugin. The workspace runs on loopback. Use fictional documents on a trusted machine. Anyone at the keyboard can select the HR role.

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

[Download the 40-second walkthrough with captions (MP4)](https://casperluket.github.io/CiteVault/watch/walkthrough.mp4)

## Verify the result

```sh
make setup db seed
make contracts lint test
pnpm --dir apps/web exec playwright install --with-deps --only-shell chromium
make replay e2e e2e-api e2e-imports
make evaluate transfer transfer-db interval-study
```

The development workspace uses `citevault`. The benchmark and static export use `citevault_study`, which denies connections from the upload role. Integration tests use `citevault_test` with real PostgreSQL roles and disposable schemas for import tests. Browser checks cover replay, the local app and [publication through the worker](apps/web/e2e/imports.spec.ts). Stop any running preview, API and web servers first. [CI](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) also rebuilds the [fictional corpus](data/seed/), published study, the [expense manuals](data/claims/), and [web contracts](apps/web/src/lib/generated/) and checks for drift before deployment.

Use [the browser checks](docs/operations.md#check-evidence-in-a-browser) to follow every example and run selected scenarios in Firefox and WebKit. From the deployed revision, use `make verify-public` to [check the public files](docs/operations.md#verify-the-published-demo) against the current commit, report and source documents.

Read the [decision record and trust boundaries](docs/architecture.md), the [row security tests](apps/api/tests/test_row_security.py) and the [browser scenarios](apps/web/e2e/policy.spec.ts). The Northstar Labs handbook is original synthetic material released under the [MIT license](data/seed/LICENSE).
