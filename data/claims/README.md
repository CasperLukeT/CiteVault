# Which rule governs this purchase?

A December purchase, January invoice and January claim can span two editions. An employee wants to know how much fits, who signs and whether the deadline has passed. [Open a claim](https://casperluket.github.io/CiteVault/) or [search the manuals](https://casperluket.github.io/CiteVault/#claim/library).

## A trail through seven PDFs

The starting example has a $420 employee-paid monitor, $120 already used and no signed exception. The company, documents and claims are fictional. All amounts are USD.

| Question | What the file establishes | Original |
| --- | --- | --- |
| What did the employee buy? | A monitor qualifies for Home office. Company equipment is excluded. | [Buying guide, pp. 1–2](editions/home.pdf#page=2) |
| Which editions apply? | December 30, 2025 governs spending. January 27, 2026 governs signatures and paperwork. | [Which date governs, p. 10](editions/clock-2024.pdf#page=10) |
| How much fits? | $500 monthly limit less $120 used leaves $380. The remaining $40 is over the limit. | [Spending limits, p. 10](editions/limits-2024.pdf#page=10) |
| Is the claim late? | The 30-day count starts after purchase. January 27 is two days before the deadline. | [Filing windows, p. 9](editions/filing-2024.pdf#page=9) |
| Would a signed exception help? | A workspace adjustment adds $70 and six days. The claim would leave $30 and be due February 4. | [Signed exceptions, p. 13](editions/rider-2024.pdf#page=13) |
| Who signs? | The $420 price exceeds the $400 authority threshold. Both the manager and finance lead must sign. | [Approval authority, p. 6](editions/approval-2026.pdf#page=6) |
| What paperwork is needed? | Attach the signed equipment agreement and an itemized receipt. | [Receipts, p. 7](editions/receipts-2026.pdf#page=7) |

The January 3 invoice is recorded but does not choose this budget. Try **Course** for an invoice-based annual budget. In **Edit claim**, try a field recorder for a third combination. Its purchase selects the spending edition and its invoice starts the filing window. Finance reviews late requests and makes every payment decision.

## How to reproduce it

Twelve buying guides cover 120 items, including twelve exclusions. Six schedules each have two editions covering 2024–25 and 2026–27. The 24 PDFs contain 228 pages and 1,368 searchable paragraphs. The same procedure appears in multiple editions. These paragraphs are not independent test samples.

1. [publish.py](publish.py) typesets the [source manuscripts](source) using ReportLab. It reopens each finished PDF with pypdf. Printed metadata, page position and line spacing recover the articles, passages and highlight coordinates in [the index](editions/index.json). Each file has a SHA-256 digest. The index contains no computed answers.
2. [The browser](../../apps/web/src/lib/claims/archive.ts) indexes the full paragraphs and headings for keyword searches. Term coverage, BM25 and a phrase bonus determine the order. The original viewer checks the PDF against the indexed digest before drawing the highlighted text.
3. [The rule reader](../../apps/web/src/lib/claims/rules.ts) recognizes a small grammar in the first boxed passage of each article. Worked examples and adjacent prose stay searchable. It indexes product names, alternate names, departments, effective windows and clauses. No filename or page number selects a rule.
4. [The calculator](../../apps/web/src/lib/claims/assess.ts) requires one applicable clause at each step. An unlisted item, unsupported wording in a required clause, out-of-range date, missing issue or overlapping match sends the case to review. An explicit exclusion is a separate outcome. Money uses whole cents. Dates use calendar days with inclusive edition boundaries. Earlier use and signed exceptions are user declarations.
5. [Note entry](../../apps/web/src/lib/claims/note.ts) is a convenience for English receipts with labelled dates and USD values. Check the fields before submitting. It handles one purchase at a time. It cannot authenticate signatures or establish the balance in a live accounting system.

With the locked Python dependencies installed, run these commands from the repository root.

```sh
uv run --frozen --project apps/api python data/claims/publish.py --check
pnpm --dir apps/web test
```

To experiment on a copy, duplicate the source folder and edit its clauses. Keep the two articles per page, the boxed first paragraph, the date header and the clause syntax. Pass the copy and a new output directory to `publish.py --build SOURCE TARGET`. Use `--index-only TARGET` to re-extract from PDFs in the same print layout. Running the script without arguments rebuilds this collection in place.

## Search across budgets and personal files

Try **Who signs for a monitor?** in the [policy library](https://casperluket.github.io/CiteVault/#claim/library). The buying guide maps the item to Home office. That term leads to the relevant approval rule in both editions, even though neither mentions a monitor. You can change the topic to view deadlines or paperwork. The other keyword matches remain available below. Unrecognized or ambiguous items fall back to ordinary text search. A related passage does not itself authorize a payment.

**Search your PDFs** reads a separate selection of local files with PDF.js. Page text is grouped into nearby lines and ranked in the browser. The reader highlights the shortest group of lines covering the best set of matching words. This mode does not calculate an expense from arbitrary prose. It works with selectable text and can miss the intended reading order in scans, complex tables or multi-column layouts. See [the file limits](../../docs/operations.md#check-a-multi-document-claim).

The [library browser test](../../apps/web/e2e/claim-library.spec.ts) selects the original manuals under new names, includes a broken file, searches for text on a later page and checks for outgoing requests beyond static assets. Other tests change the bytes behind a known PDF link, force the index to fail and restore each dependency.

## What the checks prove

[Inspect all 30 cases](https://casperluket.github.io/CiteVault/#claim/report). The [expected outcomes](../../apps/web/src/lib/claims/checks.ts) were written by hand and used during development. A hit requires the right status. For calculable claims it also requires the amount within budget, deadline and signers. A late claim still has a budget calculation.

| How editions are chosen | Exact matches |
| --- | ---: |
| Use the filing date for every lookup | 16 / 30 |
| Follow the relevant policy dates | 30 / 30 |

Both use the same PDF collection, inputs and arithmetic. Even earlier spending stays fixed to isolate edition selection. The extra date lookup matters at boundaries. Many cases inside one edition tie. The examples deliberately stress those boundaries and provide regression coverage. They do not measure accuracy on a random population of receipts.

[An end-to-end test](../../apps/web/e2e/claim-publication.spec.ts) changes a product, alias, department, limit, approver, threshold, page position and filenames. It typesets new manuals into a temporary directory, extracts them and serves the alternate collection to a real browser. The browser has to decline the old item, calculate the new balance and open the relocated clause. [Unit tests](../../apps/web/src/lib/claims/claims.test.ts) exercise all listed names across four boundary dates and remove or duplicate each required document.

The [earlier retrieval and answer study](../../data/eval/study.json) uses its own frozen sources. This claim checker does not call Gemini, rewrite the study or enforce private access controls. The [local workspace](../../README.md#run-locally) handles separately ingested documents and role-based retrieval.

## Try longer manuals

Could the opening result be a fixed response? The [publication tests](../../apps/web/e2e/claim-publication.spec.ts) start with drafts and run the same publisher as the public library. Playwright serves the new PDFs and index to an unchanged application. The original monitor disappears, so the first calculation must stop.

One test moves a pen tablet into a new department and moves its limit to page 13. A second test builds 24 manuals of 81 to 106 pages each, **2,256 pages** in total. Generated audit notes contain plausible but conflicting amounts and signers outside the binding clauses. These notes test page depth and rule selection in the supported layout. They do not add real company data to the public library.

The second test enters the alias **document wand**. Eight passages in seven files explain the result for a portable scanner.

| Check | Expected outcome |
| --- | --- |
| Budget and signers | The December limit of $455.36 less $120 gives $335.36. The crew lead and CFO must sign. |
| File on January 27 | The 26-day window closed on January 25. The claim is late. |
| Add the signed amendment | Page 105 grants $97.53 and four days. The claim is on time with $12.89 left after purchase. |
| Remove the amendment and file on January 25 | The claim is on time and $84.64 over budget. |

Follow the [local setup](../../README.md#run-locally) through installation of Chromium and `make replay`. With the preview stopped, run the two publication tests from the repository root.

```sh
pnpm --dir apps/web exec playwright test claim-publication.spec.ts --workers=2
```

The longer test checks every PDF link, quoted passage and visible highlight at desktop and mobile widths. Both collections live in temporary test directories. No public assets or database rows change.
