# Investigate a search locally

In a [local workspace](../README.md), open **Retrieval X-Ray** after a query and copy the trace ID at the bottom. The JSON and stream endpoints also return `X-CiteVault-Trace-Id`. Static replays carry no operational ID.

With locally generated credentials, run the summary from the repository root. Replace the example UUID to inspect one request.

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

## Verify the published demo

The [public inventory](https://casperluket.github.io/CiteVault/build.json) lists the Git revision and SHA-256 digests of the exported files. During a local build the revision is null unless the build environment provides `GITHUB_SHA`. The [release check](../apps/api/src/citevault/site.py) compares the exported corpus and study with their original bytes, checks the persona files against the exporter output and rejects extra documents, source maps, symbolic links and known credential strings.

Run `make verify-public` from a checkout of the deployed commit with uv and Python 3.12. This [independent check](../scripts/verify_pages.py) fetches the published index, all three persona bundles, the study and all twelve editions. It compares each file with the public inventory and checks the study and source documents against the checkout. This finds stale or mixed deployments. A manifest on the same origin cannot authenticate the publisher. Use the [deployment history](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) to trace a release.

## Limits

| Control | Default | Scope |
| --- | --- | --- |
| `CITEVAULT_SEARCH_RPM` | 120 | Both query endpoints combined per peer per API process in a rolling 60-second window. Multiple browser tabs can share a peer. |
| `CITEVAULT_LIVE_QUERY_LIMIT` | 12 | Private developer searches admitted per UTC day across processes sharing the database and settings. Set to zero to deny all. |
| JSON request | 16 KiB | Counts bytes before parsing, including chunked requests. [Document imports](imports.md) have a separate limit. |

Each allowed live search reserves a slot in PostgreSQL before external processing. An unsuccessful provider call still consumes that slot. A blocked input or an inconsistent edition request is handled locally. A single admission can involve several model calls. The counter persists across restarts even with trace recording disabled. It excludes developer recording commands and optional worker embeddings. It cannot guarantee a spending ceiling.

## Errors

An HTTP error before streaming returns `application/problem+json` with a status and a short explanation, following [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457.html). The response carries a separate `X-Request-Id` to correlate unexpected failures with the API log. A short-window refusal returns 429 with `Retry-After` in seconds. A full daily budget returns 429 without that header. If the daily counter is unavailable, the live request fails closed with 503.

A failure after streaming starts produces an error event and a terminal event when the connection permits. The client discards drafts and offers **Use local search** after external failures. Check [transport tests](../apps/api/tests/test_problems.py), [quota and cancellation tests](../apps/api/tests/test_diagnostics.py) and [provider failure tests](../apps/api/tests/test_live.py).

[Back to CiteVault](../README.md)
