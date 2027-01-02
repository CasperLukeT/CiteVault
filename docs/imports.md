# Publish a policy locally

An HR reviewer wants to move the deadline for returning a borrowed monitor from Friday to Monday. Managers should see the new deadline as soon as the replacement is ready. Employees should see neither edition.

Use fictional documents on a trusted local machine. Anyone at the keyboard can choose the HR persona. The [public replay](https://casperluket.github.io/CiteVault/) has no upload service.

![The local HR form asks who can read the policy and when the new edition takes effect.](import.png)

## Try two editions

From the cloned repository, run [`make up`](../README.md#run-locally). This starts the service and a text worker. If you already run the API and frontend directly, start `make worker` in another terminal. Use `CITEVAULT_ALLOW_UPLOAD=true` in your local `.env` for that direct setup.

1. Save the example below as `returns.md`. Open the [workspace](http://127.0.0.1:3000/#workspace), choose **HR & Security** and open **Import** in the policy vault.
2. Select the file. Set the title to **Equipment returns**, code to **IT-861**, department to **IT**, audience to **Managers and HR**, and effective date to March 1, 2026. Select **Submit for import**.
3. When the job shows **Published**, open the file and confirm the Friday deadline. In the file on disk change Friday to Monday.
4. Choose **New version** for Equipment returns. The audience is inherited. Select the edited file, set April 1, 2026 and submit. The earlier edition should read **Superseded**.
5. Switch to **Manager**, select **Equipment returns · v2 (current)** and ask “When should I return borrowed monitors?” Check the Monday highlight.
6. Choose **By date**, select **IT-861** and check March 31, 2026. Ask the same question about v1. The deadline was Friday. Switch to **Employee** and check that this policy is absent from the library, edition picker and date search.

```markdown
# Equipment returns

## Loan kit

Return borrowed monitors by Friday.
```

The [browser tests](../apps/web/e2e/imports.spec.ts) repeat this on desktop and mobile. They also import [two PDFs](../data/seed/docs/), compare the allowance rows and remove one source. A third file arrives while the reader is composing a question. The test checks that the original editions stay selected.

With three or more editions, choose **Compare from** in the search scope and use **Later version** to choose the other edition. An older pair stays available even after publication. Open the current file from the historical notice to inspect it without moving either citation.

Run `make e2e-imports` with the development servers stopped. Each viewport gets its own [disposable schema](../apps/api/tests/isolated.py). The [publication scenario](../apps/web/e2e/publication.spec.ts) replaces HR-104 while an employee is checking a purchase. After the catalog refresh the estimate disappears, the old comparison remains visible and **Current limit** reads the replacement. This scenario runs only when Playwright starts the test library itself. CI uses a separate, temporary database volume for the packaged app.

## Choose a reader

| Command | Behavior |
| --- | --- |
| `make up` or direct `make worker` | Reads selectable text on single-column pages, simple ruled tables and UTF-8 Markdown. Uses the local text index by default. |
| `make up-layout` or direct `make worker-docling` | Installs the optional CPU dependencies and pinned weights on first use. Uses local layout and table detection for PDFs. Markdown follows the same text path. |
| `make check-layout-image` or direct `make worker-check` | Exercises the Docling path with reimbursement rows and a rotated support matrix. Checks text and box positions against the reference documents. |

Use one worker configuration per queue. The seeded benchmark uses a [separate reader](../apps/api/src/citevault/adapters/parsing/handbook.py) tailored to the numbered Northstar handbook. Its scores say nothing about the accuracy of arbitrary imported tables.

The [model installer](../apps/api/src/citevault/worker/models.py) verifies sizes and SHA-256 digests for [Heron](https://huggingface.co/docling-project/docling-layout-heron/tree/8f39ad3c0b4c58e9c2d2c84a38465abf757272d8) and [TableFormer](https://huggingface.co/docling-project/docling-models/tree/fc0f2d45e2218ea24bce5045f58a389aed16dc23). The files stay in the worker image or in `.models/docling` for a direct installation. The [layout reader](../apps/api/src/citevault/adapters/parsing/layout.py) runs offline with OCR disabled. Review difficult layouts against the original. Scanned pages, merged cells and multi-page tables may be skipped or misread.

- PDFs must be at most 10 MiB and 40 pages. [Preflight](../apps/api/src/citevault/adapters/parsing/preflight.py) checks dimensions and rejects encryption, attachments and document scripts detected by PDFium. Markdown must be at most 1 MiB and contain valid UTF-8 text.
- The [splitter](../apps/api/src/citevault/adapters/parsing/chunks.py) limits each passage to 1,200 characters and each section to six passages and 2,400 characters. It rejects oversized rows and documents with more than 1,024 passages. A long PDF paragraph can have several excerpts sharing its original bounding box.
- The [ranking step](architecture.md#when-an-imported-paragraph-does-not-fit) scores overlapping parts of long paragraphs. Open **How we searched** to see the winning part and expand the rest. The original source and citation remain intact. [Try two ready-made files](../data/eval/passages/README.md#reproduce) to find a price at the end of one policy and test a missing condition in another.
- The [parser subprocess](../apps/api/src/citevault/worker/process.py) receives the bytes over standard input, a temporary working directory and an allowlist of environment variables. The default deadlines are 12 seconds for preflight and 120 seconds for extraction. The process runs with the host user's file permissions. These controls do not isolate hostile files. Use stronger OS isolation and file screening before accepting untrusted uploads.

## What happens during an import

| Status | What the reader sees | What the reviewer can do |
| --- | --- | --- |
| Queued or running | The last published edition stays available. | Check **Recent imports**. Start the worker if a new job remains queued. |
| Published | A fresh lookup can retrieve the new sections. Previous editions require an explicit history scope. | Open the source and verify the affected passages. |
| Needs attention | The draft stays outside search and file access. | Choose **Add replacement**. A new version number preserves the failed attempt. |
| Outdated | A late result cannot replace a newer edition. | Inspect the current file before deciding whether another revision is needed. |

A draft and its job are inserted together. Retrying the same request ID with the same metadata and bytes returns the existing job. A change to either requires a fresh ID. Policy codes are unique across families. The reviewer must explicitly choose the audience for a new policy. The API rejects future effective dates and dates earlier than the current policy. The browser and PostgreSQL use the UTC calendar date. Version numbers follow allocation order.

A worker claims one job with `FOR UPDATE SKIP LOCKED`. The default lease lasts 180 seconds and renews every 45 seconds during preparation. Parsing and model calls do not hold a database transaction open. Later attempts receive a new lease token. A worker that loses the token or misses its deadline can no longer publish. Retryable errors have two further attempts after delays of 5 and 10 seconds. An invalid document stops immediately.

The final transaction locks the job and policy family, checks the active edition, inserts the evidence, changes visibility and records completion. It checks the token and expiry once more before commit. A failed write rolls the entire change back. Original bytes, failed drafts and job history remain in the local database. There is no automated retention policy.

[Queue SQL](../apps/api/src/citevault/adapters/db/jobs.py) · [Worker](../apps/api/src/citevault/worker/runner.py) · [Concurrent publication and lease tests](../apps/api/tests/test_ingestion.py)

## HTTP contract

The [API documentation](http://127.0.0.1:8000/docs) exposes the schema. Sign in to the local demonstration with `POST /api/v1/demo/session` and `{"persona":"hr_security"}`. Keep the cookie for subsequent requests.

Send `POST /api/v1/documents` with `X-CiteVault-Upload: confirm`, one multipart file named `file` and one JSON text field named `metadata`. The browser sends the following shape for a new policy.

```json
{
  "request_id": "80776f31-20cb-4845-b0dc-c657bafeeb2c",
  "target": {
    "mode": "new",
    "family": "it-861",
    "code": "IT-861",
    "title": "Equipment returns",
    "department": "it",
    "min_role": "manager"
  },
  "effective_from": "2026-03-01",
  "source_type": "markdown",
  "embed_requested": false
}
```

For the second edition, use a fresh request ID, change the effective date and replace `target` with `{"mode":"edition","family":"it-861"}`. The server inherits the original code, title, department and minimum role.

A `202` reply contains the document ID. Poll `GET /api/v1/documents/{document_id}/status` or list the latest 25 jobs with `GET /api/v1/imports`. These reads return `404` outside the local HR scope. A `409` indicates a conflicting request or edition. A `422` indicates invalid metadata or a failed file check. An upload can still fail during extraction after admission.

### Optional embeddings

The default import makes no provider calls. To embed fictional passages, follow the [private setup](../data/fixtures/README.md#private-developer-mode), set `CITEVAULT_WORKER_EMBEDDINGS=true` for both API and worker, restart them and explicitly approve external processing on the upload. The query opt-in remains separate. Only select this option for data you are permitted to share with the provider.

The request needs both `embed_requested: true` and `X-CiteVault-External-Processing: allow`. The worker reuses matching input digests for the configured model and sends missing passages in batches of up to 24. A retry can reuse a finished batch. A provider call that completed before an interrupted cache write can be repeated.

[Upload API](../apps/api/src/citevault/api/uploads.py) · [Permission tests](../apps/api/tests/test_upload_api.py) · [Architecture](architecture.md) · [Back to CiteVault](../README.md)
