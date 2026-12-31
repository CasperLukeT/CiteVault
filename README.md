# CiteVault

**Which reimbursement limit applies today?** Approving a claim from an old handbook can cost more than the current policy allows. CiteVault lets an employee or reviewer follow each figure to the exact row in the right PDF.

At fictional Northstar Labs the monthly remote-work limit fell from **$500 to $300** on January 1, 2026. A claim at the old limit would exceed the new cap by **$200 (40% of the old limit)**. This example measures a policy change. No business savings are assumed.

**[Open the interactive demo](https://casperluket.github.io/CiteVault/)** · [Inspect v1](data/seed/docs/remote-work-v1.pdf) · [Inspect v2](data/seed/docs/remote-work-v2.pdf) · [Engineering decisions](docs/architecture.md)

[![CiteVault compares the two monthly limits and highlights the current value in its source table.](docs/preview.png)](https://casperluket.github.io/CiteVault/)

## Try it in 40 seconds

1. Select **$500** and **$300**. Check the highlighted row on page 2 of each edition.
2. Select **Remove v1 evidence**. The second amount stands on its own. Both the percentage and the dollar change disappear.
3. Choose **Restricted case** as Employee, then switch to **HR & Security**. Watch how the answer and source library change.
4. Choose **Missing policy**. With insufficient evidence the system declines to answer.

GitHub Pages replays a fixed set of queries run against PostgreSQL. All sample files and personas are public. The role switch simulates different views. To test access enforcement or ask a new question, run the API locally.

## How the answer is built

- **Publication** reads numbered PDF sections and tables. Each table row keeps its column labels, page, bounding box and edition. The source bytes and their SHA-256 digest are stored together.
- **Retrieval** runs English full-text search under PostgreSQL row-level security. Ordinary queries see current editions. A comparison runs one search per edition in the same database snapshot.
- **Evidence** distinguishes a linked excerpt from a checked amount. The comparison requires matching categories, currencies and periods. Decimal arithmetic computes the change from the retrieved rows.
- **Inspection** checks the PDF digest in the browser, then maps the matched box to the PDF.js viewport. Try rotating the page or changing the zoom.

This baseline uses extractive answers. It supports the included handbook layout and English questions with enough matching terms. A quoted passage can be relevant without answering the full question. The worked example alone gives no estimate of retrieval accuracy.

## Run locally

Use a dedicated development machine with Python 3.12, [uv](https://docs.astral.sh/uv/), Node 24.24, pnpm 11.25, Docker Compose v2 and GNU Make. The shell commands below target Linux or WSL. No model key is required.

```sh
git clone https://github.com/CasperLukeT/CiteVault.git
cd CiteVault
make demo
```

Open [the local replay](http://127.0.0.1:4173/). The command generates local credentials on first run, starts PostgreSQL on loopback port 56432, migrates and seeds a dedicated database, and builds the static site. Press Ctrl+C to stop the preview. Use `docker compose stop` to stop PostgreSQL while keeping its data.

For a fresh query against the database, run `make setup db seed`, then `make api` and `make web` in separate terminals. Open [the workspace](http://127.0.0.1:3000/) or [the API docs](http://127.0.0.1:8000/docs). Try “How much is the ergonomic equipment limit?” and use the selector above the input to change editions. The demo persona is selectable by design. Keep this development service local and use fictional data only.

## Verify the result

```sh
make setup db seed
make contracts lint test
pnpm --dir apps/web exec playwright install --with-deps --only-shell chromium
make replay e2e
```

Tests use a separate `citevault_test` database and real PostgreSQL roles. [CI](https://github.com/CasperLukeT/CiteVault/actions/workflows/verify.yml) also rebuilds the [fictional corpus](data/seed/) and [web contracts](apps/web/src/lib/generated/) and checks for drift before deployment.

Read the [decision record and trust boundaries](docs/architecture.md), the [row security tests](apps/api/tests/test_row_security.py) and the [browser scenarios](apps/web/e2e/policy.spec.ts). The Northstar Labs handbook is original synthetic material released under the [MIT license](data/seed/LICENSE).
