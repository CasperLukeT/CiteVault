# Operate a local workspace

## Start the local workspace

Run [`make up`](../README.md#run-locally) from a fresh clone. The Makefile uses Python 3 to generate a private `.env` on first run. An unchanged copy of `.env.example` works too. A customized file retains its existing values, including blanks. Bootstrap creates missing roles and will never reset a password. Keep the matching file and database volume together. The stack is intended for a single developer, with fictional documents only.

| What to check | Expected result |
| --- | --- |
| `docker compose -f compose.yaml -f compose.imports.yaml ps -a` | PostgreSQL, web, API and worker become healthy. The one-time setup service exits with code 0. In `make browse` mode there is no running worker. |
| [`/api/v1/health`](http://127.0.0.1:3000/api/v1/health) | `{"status":"ok"}` after model loading, with a working policy reader. A 503 can signal a grant or row-security change. Investigate before using the workspace. |
| [Workspace](http://127.0.0.1:3000/#workspace) | The comparison opens with two cited limits. A personal search stays on the machine. Switching to HR exposes Import in the two publication modes. |
| `make verify-local` | The same HR file returns 404 for Employee. Both allowance PDFs match their recorded digests. Removing one source suppresses the calculation. This submits two sample queries and creates no documents. |
| `docker compose run --rm --no-deps setup python -m citevault.traces` | With PostgreSQL running, inspect local counts from a short-lived container. Append `--id` and a trace ID for details. |

Use `make stop` to stop the stack while preserving the database. If ports are busy, edit `CITEVAULT_WEB_PORT` (3000) or `CITEVAULT_DB_PORT` (56432) in `.env` and rerun the chosen command. The API has no published port in Compose. Only Nginx forwards requests under `/api/v1/`. Avoid public tunnels and keep both bindings on [host loopback](https://docs.docker.com/engine/network/port-publishing/#publishing-ports). Docker warns about local-network reachability on releases before 28.0.0.

If a document stays in the queue, check the worker status. Its heartbeat expires after 90 seconds without a successful queue poll or lease renewal. An unhealthy status alone does not restart the service. Check the [import stages](imports.md#what-happens-during-an-import), wait for an active parse to finish, then stop and restart the intended mode. The queue survives a restart. Another worker can reclaim an expired lease. Do not run both parser modes against the same queue.

The [configuration check](../scripts/check_stack.py) inspects the resolved settings without printing credentials. Avoid sharing raw Compose configuration, container inspection output or `.env` in issue reports.

## Check a policy on a specific day

In the local workspace, choose **By date** below the answer, select **HR-104** and enter December 31, 2025. Choose **Use v1 for search**. The next question stays on that edition and day until you change the scope or clear the date. External processing is off when you change the selection.

For an API check, use a local demo session. Read `GET /api/v1/documents?include_superseded=true` for the available editions. Send the following body to `POST /api/v1/query` or `POST /api/v1/query/stream`.

```json
{
  "question": "What was my monthly remote-work allowance?",
  "scope": {
    "mode": "version",
    "family": "remote-work",
    "version": 1,
    "effective_on": "2025-12-31"
  }
}
```

Expect USD 500 per month, page 2. Change only the day to `2026-01-01`. The response abstains with no citations, and the stream reports `conflict`. Change the version to 2 as well and the result becomes USD 300. Omitting `effective_on` requests an edition by number alone. Use a calendar date, without a time or offset.

## Investigate a search

In a [local workspace](../README.md), open **How we searched** after a query and copy the trace ID at the bottom. The JSON and stream endpoints also return `X-CiteVault-Trace-Id`. Static replays carry no operational ID.

For a direct development installation, run the summary from the repository root. Replace the example UUID to inspect one request.

```sh
make traces
uv run --frozen --directory apps/api python -m citevault.traces --id 11111111-1111-4111-8111-111111111111
```

The summary groups requests from the last 24 hours by outcome and generation mode. The ID lookup ignores that time window. An empty list means no matching trace was stored.

| Signal | Interpretation |
| --- | --- |
| `elapsed_ms` | Time from search admission to result preparation, terminal stream frame or interruption. Includes queueing for the model. Excludes the trace write and browser rendering. |
| `p50_ms`, `p95_ms` | Discrete percentiles of that time within the group. The public study separately measures just the warm reranker. |
| `embedding`, `generation` | Distinguish an exact recording, a live model and a missing stage. A verified amount can come from independent extraction. |
| `reported_live_tokens` | Tokens reported by completed live generation and rewrite calls. Excludes embeddings, recordings and any usage unavailable when a call failed. Use the provider console for billing. |
| `input_flag`, `source_flag` | A detector flagged the question or a retrieved passage. Review the detector and reproduce with a synthetic example before drawing conclusions. |
| `interrupted` | No terminal frame was observed. Switching personas or closing a tab can cause this. |

The default setup enables `CITEVAULT_RECORD_TRACES` in the local `.env`. Set it to `false` and restart the API to stop recording. A write has a one-second budget and is best effort. The [table](../apps/api/alembic/versions/0005_diagnostics.py) stores a random ID, time, persona, scope type, bounded flags and counts. It omits question and answer text, file and passage IDs, cookies and network addresses. The database owner runs the CLI. The web service cannot read saved summaries. There is no automatic deletion in this local project. Protect the volume and set a retention policy before using it with other people.

## Check a multi-document claim

At [the expense desk](https://casperluket.github.io/CiteVault/), select **Edit claim** to change the item, purchase date, invoice, filing date and earlier use. The form shows which period that use belongs to. Confirm the fields when pasting a description. Approval still depends on the price even if less fits the budget.

In **Show 7 sources**, open a PDF and compare the highlighted passage with the quote. **What if a policy is missing?** withholds a required manual until you restore it. The [claim report](https://casperluket.github.io/CiteVault/#claim/report) re-runs both methods on the complete library. See [the reproduction notes](../data/claims/README.md) for the clause format and limits.

To search documents without publishing them, open [the library](https://casperluket.github.io/CiteVault/#claim/library) and choose **Search your PDFs**. Select up to 50 text PDFs together, within 64 MB and 1,000 pages. The reader limits indexing to 8 million characters or 65,000 passages. Reduce the selection if it reports an incomplete set. The results are searchable in the current dialog. They do not enter the calculation, the database or the replay. Use the [import workflow](imports.md) for role-based publication.

## Verify the published demo

The [public inventory](https://casperluket.github.io/CiteVault/build.json) lists the Git revision and SHA-256 digests of the exported files. During a local build the revision is null unless the build environment provides `GITHUB_SHA`. The [release check](../apps/api/src/citevault/site.py) compares the exported corpus and both studies with their original bytes, checks the persona files against the exporter output and rejects extra documents, source maps, symbolic links and known credential strings.

Run `make verify-public` from a checkout of the deployed commit with uv and Python 3.12. This [independent check](../scripts/verify_pages.py) fetches both entry pages, all three persona bundles, the [original](../data/eval/study.json) and [follow-up](../data/eval/transfer/reader.json) studies, all twelve handbook editions, the 24 expense PDFs and their index, the role-access study and the two videos, poster and link previews for [claims](walkthrough/claim.png) and the [tour](walkthrough/share.png). It compares each file with the public inventory and checks both studies, source documents and media against the checkout. This finds stale or mixed deployments. A manifest on the same origin cannot authenticate the publisher. Use the [deployment history](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) to trace a release.

The [40-second walkthrough](https://casperluket.github.io/CiteVault/watch/) uses browser captures from [the published replay](https://github.com/CasperLukeT/CiteVault/commit/acddae37a46c). The cursor, framing and English captions guide the viewer through six scenes. The cuts omit loading time. Use the measured study for latency.

The [player tests](../apps/web/e2e/walkthrough.spec.ts) check chapter jumps, MP4 byte ranges, WebM playback and the transcript. If both formats fail, selecting a chapter shows its text. With JavaScript disabled, the browser provides native video controls. Only the replay build copies the media into the site. Opening the workspace or study does not load it.

## Check evidence in a browser

From a development checkout, build the local replay with `make setup db replay`. Run `make e2e` with Playwright Chromium installed. The [citation tests](../apps/web/e2e/evidence.spec.ts) follow every guided answer for each persona, each required passage in both studies and the references shown in the answer comparisons. They compare the edition, original file link, selected page and visible text with the recorded evidence.

The [new questions](https://casperluket.github.io/CiteVault/#results/transfer) load their data on demand. Pick **Laptop or phone**, then switch from **With Gemini** to **Local checks**. Open the misleading reference on the phone question. After closing the PDF, select **Change the role** to compare access to the same purchasing rule. **Copy case link** preserves the topic and answer method. In the local workspace, study links open the public originals on GitHub so the study never depends on which files the signed-in persona can read.

To check compatibility, install two additional browser engines and run the shorter suite.

```sh
pnpm --dir apps/web exec playwright install --with-deps firefox webkit
make e2e-browsers
```

These scenarios check focus return, persona changes, policy history, rotated highlights, the results dialog and script restrictions. The [purchase check](../apps/web/e2e/expense.spec.ts) measures the highlight relative to the rendered page, converts its four edges back to PDF points and checks them against each edition. That comparison includes a zoom change and a quarter turn. Mobile checks use a simulated touch viewport. They cannot establish compatibility with every physical device.

## Limits

| Control | Default | Scope |
| --- | --- | --- |
| `CITEVAULT_SEARCH_RPM` | 120 | Both query endpoints combined per peer per API process in a rolling 60-second window. Multiple browser tabs can share a peer. |
| `CITEVAULT_LIVE_QUERY_LIMIT` | 12 | Private developer searches admitted per UTC day across processes sharing the database and settings. Set to zero to deny all. |
| JSON request | 16 KiB | Counts bytes before parsing, including chunked requests. [Document imports](imports.md) have a separate limit. |

Each allowed live search reserves a slot in PostgreSQL before external processing. An unsuccessful provider call still consumes that slot. Blocked input, conflicting edition requests and questions that leave too little room to rank a passage are rejected locally before a slot is reserved. A single admission can involve several model calls. The counter persists across restarts even with trace recording disabled. It excludes developer recording commands and optional worker embeddings. It cannot guarantee a spending ceiling.

## Errors

An HTTP error before streaming returns `application/problem+json` with a status and a short explanation, following [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html). The response carries a separate `X-Request-Id` to correlate unexpected failures with the API log. A short-window refusal returns 429 with `Retry-After` in seconds. A full daily budget returns 429 without that header. If the daily counter is unavailable, the live request fails closed with 503.

A failure after streaming starts produces an error event and a terminal event when the connection permits. The client discards drafts and offers **Use local search** after external failures. Check [transport tests](../apps/api/tests/test_problems.py), [quota and cancellation tests](../apps/api/tests/test_diagnostics.py) and [provider failure tests](../apps/api/tests/test_live.py).

[Back to CiteVault](../README.md)
