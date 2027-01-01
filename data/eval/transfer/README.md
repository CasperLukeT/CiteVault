# When a citation answers the wrong question

Company laptops lock after **five minutes**. The handbook says nothing about a phone timeout. The original local reader quoted the laptop rule for both devices. With the same passages and Gemini, CiteVault answered the laptop question and declined the phone question. A [later offline check](#offline-recheck) also catches the error, with a cost in missed answers.

[Compare the decisions](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock) · [Inspect a missed answer](https://casperluket.github.io/CiteVault/#results/transfer/office-overlap) · [Check the registration](https://github.com/CasperLukeT/CiteVault/tree/cfe8ce5ef69da2e69ca35296695bc67acf2ebd6c/data/eval/transfer)

## First measurement

Run [`0185e967e3b3`](results.json) · [Search orders](../../fixtures/transfer/search.json) · [Model outputs](../../fixtures/transfer/generations.json)

| Reader | Complete | Correct refusals | Missing-rule pairs | Access pairs | All pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Offline | 14/32 | 9/12 | 4/8 | 2/4 | 6/12 |
| First match | 14/32 | 9/12 | 4/8 | 2/4 | 6/12 |
| Hybrid + local checks | 14/32 | 9/12 | 4/8 | 2/4 | 6/12 |
| Hybrid + Gemini + checks | 30/32 | 12/12 | 8/8 | 4/4 | 12/12 |

A pair earns one point only if the reader answers the supported question completely and declines its counterpart.

| Search | All evidence | Recall@5 | MRR | nDCG@5 | Mean characters |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full text | 32/32 | 1.000 | 0.979 | 0.983 | 914 |
| Vector | 32/32 | 1.000 | 1.000 | 1.000 | 925 |
| Fusion | 32/32 | 1.000 | 1.000 | 1.000 | 949 |
| Full text + reranker | 32/32 | 1.000 | 0.984 | 0.988 | 916 |
| Fusion + reranker | 32/32 | 1.000 | 0.984 | 0.988 | 945 |

Both changes below use the same answerable questions. Differences and 95% bootstrap intervals are in percentage points.

| Comparison | Wins | Losses | Ties | Change | Interval |
| --- | ---: | ---: | ---: | ---: | ---: |
| Evidence with reranked fusion vs full text | 0 | 0 | 32 | +0.0 | +0.0 to +0.0 |
| Complete answers with Gemini vs local checks on hybrid results | 16 | 0 | 16 | +50.0 | +31.2 to +68.8 |

The 36 saved completions used 40,995 tokens. Median time to first text was 0.65 s. Generation took 0.86 s at p50 and 2.02 s at p95. These timings exclude incomplete requests, pacing, retrieval and playback.

### What changed

- **Generation made the difference here.** The three local controls produced identical final texts and citations in all 44 cases. The assisted path completed 16 more answers and corrected three unsupported answers. Besides the phone, the local reader confused an employee's notice period with an approval deadline and treated home renovation as moving house. All three misleading extracts cited real passages. The additional policy rules from the first study did not activate on these cases.
- **More search machinery did not improve coverage.** With full sections, all five searches reached the ceiling. The zero-width interval reflects identical outcomes in this sample. It cannot establish equivalence elsewhere. For an [order of exactly USD 1,000](https://casperluket.github.io/CiteVault/#results/transfer/small-order), fusion ranked the approval *section* first. The reranker moved the introduction above it. Both methods favored the row for orders over USD 1,000. Including the adjacent row supplied the correct rule for an order exactly at the boundary. Open **Required evidence** to compare the rows.
- **The same risk appears in leave allowances.** On the [six-year service question](https://casperluket.github.io/CiteVault/#results/transfer/long-service), the reranker preferred the row for two to under five years. Reading that row alone could suggest 23 days of leave. The answer cited the neighboring row granting 26 days at five years or more.
- **Two answers stopped before generation.** The correct passage ranked first in each edition. For [meeting hours](https://casperluket.github.io/CiteVault/#results/transfer/office-overlap), the highest scores were 0.01008 and 0.00620. For an [overdue response](https://casperluket.github.io/CiteVault/#results/transfer/missed-target), the best score was 0.00036. All were below the 0.05 gate. On the unsupported phone question, the laptop passage scored 0.99923. A score measures relevance, not whether the policy actually covers the request.
- **A pass is limited.** The assisted reader cited 36 passages across its 30 complete answers, with no citations outside the expected sets. A phrase match cannot establish every claim. No independent human adjudication or business impact measurement took place.

### Cost and reproducibility

The run used 40 new question embeddings in two batches. Of 44 searches, eight did not trigger generation. The 36 successful `gemini-3.5-flash-lite` completions required **41 generation attempts**. Three HTTP 503 responses are in the saved entries for `supplier-drive`, `moving-leave` and `urgent-release`. Two more stopped the capture after 15 completions, before `unused-expenses`. The interrupted process wrote no entry for those failures, so `usage.prior_failures` counts only the three attached to completed records. The run resumed from the first missing prompt. Token totals cover successful completions only.

- `make transfer` replays the [original inputs](../../fixtures/transfer/) and checks every output against [results.json](results.json) without provider credentials, PostgreSQL or a model download.
- `make transfer-db` uses the local model and isolated study database after `make setup db`. It reports differences in SQL ranks, contexts, required evidence, gates and prompts. It never replaces measured data or sends a prompt to a provider.
- `uv run --frozen --directory apps/api python -m citevault.evaluation.transfer.scorecard` prints the tables. The [web data](reader.json) also includes source coordinates for the missed answers. CI checks the tables and the web data against this run.

### Repeating search on a different CPU

The [first Linux CI check](https://github.com/CasperLukeT/CiteVault/actions/runs/53169961268) compared fresh PostgreSQL and reranker output to the saved Windows AMD64 run. SQL ranks, required evidence coverage and generation gates agreed. The order or membership of selected passages differed on 6 offline searches and 15 hybrid searches. Only two generation inputs changed, for `conference-meals` and `moving-address-absent`. The prompt builder puts sources back in reading order. A ranking change alone need not affect the prompt.

On a [subsequent Linux run](https://github.com/CasperLukeT/CiteVault/actions/runs/53176533875/job/164670414108), 11 hybrid contexts differed only in order and 4 differed in membership. Both changed generation inputs above used different source sets. Offline, 4 lists differed in order and 2 in membership. All 44 updated offline answers and checks matched. An intervening runner had no differences in the same [comparison step](https://github.com/CasperLukeT/CiteVault/actions/runs/53175584726/job/164667320063). That build did not ship because of a separate weekday parsing regression.

The [comparison command](../../../apps/api/src/citevault/evaluation/transfer/recheck.py) makes no model calls. Each run describes its own environment. Changed inputs cannot reuse the original completions, so matching outcomes on those fresh inputs remain unverified.

## Offline recheck

We designed the [wording check](../../../apps/api/src/citevault/rag/extract_scope.py) after seeing the first results. We reran the local reader on exactly the same 44 full-text searches with the same reranker output, roles, editions, labels and scorer. This is a regression check on known failures. No Gemini calls or extra retrieved passages were needed.

| Reader | Complete | Correct refusals | Missing-rule pairs | Access pairs | All pairs |
| --- | ---: | ---: | ---: | ---: | ---: |
| First offline reader | 14/32 | 9/12 | 4/8 | 2/4 | 6/12 |
| Wording check | 9/32 | 12/12 | 5/8 | 1/4 | 6/12 |
| Updated offline reader | 11/32 | 12/12 | 5/8 | 2/4 | 7/12 |

The wording check prevented three misleading answers while losing five that passed the original rubric. A subsequent [table check](../../../apps/api/src/citevault/rag/interval_evidence.py) answered two questions the original reader had declined. The other 34 kept the same text and citations across all three versions. We have no measured cost for either type of mistake.

- [Exactly USD 1,000](https://casperluket.github.io/CiteVault/#results/transfer/small-order/updated) belongs to the first band. The next one starts one cent later. The manager gets the row and both conditions. The employee still gets no evidence.
- [Six completed years](https://casperluket.github.io/CiteVault/#results/transfer/long-service/updated) reaches the last row. The annual allowance assumes a full-time employee working a full year. January 1 is the service measurement date.

These are known questions that informed the two checks. The application reads thresholds from the selected rows. The earlier recordings, relevance scores and scoring labels have not changed. A [separate boundary test](../intervals/README.md) varies the totals, years and exceptions. The interactive examples let you change a value without changing the saved question, result or score.

The [first revision](https://github.com/CasperLukeT/CiteVault/blob/60a14cff82dc1d141c99bc10ef6e50ff51d67982/data/eval/transfer/reader.json) scored 10/32 and 12/12 with seven correct pairs. Testing [long imports](../passages/README.md) exposed another way to join unrelated rules. Requiring a match within a sentence cost one additional answer here. Both revisions use the original search results.

| Case | What the wording check changed |
| --- | --- |
| [Screen lock](https://casperluket.github.io/CiteVault/#results/transfer/laptop-lock/updated) | Kept the laptop answer and withheld it for a phone. |
| [Loan laptop](https://casperluket.github.io/CiteVault/#results/transfer/loan-files/updated) | The first sentence names the laptop. The second says what happens to files on return. The reader now misses that connection. |
| [Moving leave](https://casperluket.github.io/CiteVault/#results/transfer/moving-leave/updated) | Kept the moving allowance and declined the renovation question. |
| [Address change](https://casperluket.github.io/CiteVault/#results/transfer/moving-address/updated) | Caught the unsupported approval deadline. Also lost the notice period because the question used “new” and “tell”. |
| [Supplier drive](https://casperluket.github.io/CiteVault/#results/transfer/supplier-drive/updated) | Did not match “store” to “hold”. |
| [Short notice](https://casperluket.github.io/CiteVault/#results/transfer/short-notice/updated) | Did not infer that 24 hours is below the 48-hour threshold. |
| [Duty officer](https://casperluket.github.io/CiteVault/#results/transfer/officer-conflict/updated) | Lost the answer for the authorized role. The question asks who receives a record and the passage says where to send it. Access enforcement still held for the restricted role. |

Open **Offline**, switch between **First run** and **After update**, then expand **Inspect the original answer**. The original citation still opens the source. In the local workspace, the related passage is available separately from the answer.

`make transfer` checks both [the original measurement](results.json) and [the offline recheck](reader.json) with separate identifiers. The first run always uses the registered reader. The recheck runs today’s fallback and verifies every change against the earlier citation and the original question. The corpus, raw searches and provider responses stay unchanged.

## Original protocol

The [registration](https://github.com/CasperLukeT/CiteVault/tree/cfe8ce5ef69da2e69ca35296695bc67acf2ebd6c/data/eval/transfer) predates measurement. The protocol below is retained for comparison.

A rental car limit is evidence for a rental car. Does it also establish a separate insurance limit? One decision is useful only if the reader can trust the system to decline the other.

This is the scoring plan for a follow-up to the [first study](../README.md). The reader and its checks start at [3111444](https://github.com/CasperLukeT/CiteVault/tree/3111444197f2c6bae34d853bed6d633c24a8591a). The earlier study informed those checks. This file, the [questions and required sources](questions.json) and the [scoring program](../../../apps/api/src/citevault/evaluation/transfer/) are published before running these questions against the reader.

## What is new

The follow-up contains **44 cases** on the same twelve fictional editions. It has 40 distinct question texts. Four requests appear twice to test access. Every positive case has a different fact group. The 39 required passages share neither a key nor normalized text with any passage *labeled as required* in the earlier 54 development and regression cases.

The author knew the handbook and the existing implementation when writing these cases. The earlier retriever and model could already have seen these passages as neighboring text or distractors. This test measures behavior on newly labeled questions within the handbook. It cannot establish performance at another company, on newly imported documents or on questions written by employees.

| Decision | Count | What must happen |
| --- | ---: | --- |
| Supported question | 32 | Return every labeled fact and required source. |
| Nearby rule is absent | 8 | With the same role and editions, decline the unsupported question even if a related rule ranks highly. |
| Evidence is inaccessible | 4 | With the same question and editions, decline for the restricted role. Keep the hidden family out of the retrieval trace. |

Twelve of the supported questions also serve as positive controls for refusals. The **pair score** counts a pair only when its answer is complete *and* its matching refusal is correct. Always declining earns zero pairs. The twelve pairs reuse cases, so they do not increase the sample size. Keep the eight missing-rule pairs and four access pairs identifiable in the results.

## Comparisons fixed before measurement

All searches allocate four distinct sections in total, split evenly between editions on comparisons. Retrieve up to 25 candidates per method per edition. Use the existing equal-weight reciprocal rank fusion with a constant of 60 and send at most 20 candidates per edition to the pinned local reranker. The generation threshold remains 0.05 per edition. No search rewrite is allowed in this experiment.

**Question 1.** With the same section budget, does hybrid search with reranking retrieve all required evidence more often than full-text search? Count complete contexts among 32 answerable questions. Show exact vector retrieval, fusion alone and reranking without a query vector as additional controls. Keep the section-level metrics separate.

**Question 2.** On the same hybrid contexts, what changes when Gemini drafts the answer? Compare complete answers with and without generation, along with required refusals and the pair score. Report any gain in answers next to any increase in unsupported answers. Also show two practical reference points.

| Answer path | Query vector | Answer model | Local processing |
| --- | --- | --- | --- |
| Offline reader | None | None | Keyword search, reranking and policy checks as for an unrecorded local question |
| First match | Recorded | None | First qualifying extract per edition on the hybrid context |
| Hybrid with local checks | Recorded | None | Hybrid context, generation gate and local policy rules |
| Hybrid with assistance | Recorded | Gemini when the gate permits | Same context, gate, citation checks and policy rules |

The two primary comparisons use paired wins, losses and ties on the 32 answerable cases. Compute the difference in complete outcomes and a 95% percentile bootstrap interval over whole fact groups with 5,000 draws and seed 417. Report counts for the small refusal and pair subsets. Do not combine these results with the earlier regression totals.

## Scoring and failure handling

Reuse the [original evaluator](../../../apps/api/src/citevault/evaluation/answers.py). Each required group needs one of its listed passage keys. Every labeled fact must occur in the displayed answer under the same case-insensitive, whitespace-normalized span test. A partial response fails completeness. A response with evidence on a refusal case counts as overreach. A missing required source counts against the system even when the displayed text is plausible. Record other citations separately.

Phrase matching may miss good paraphrases. It cannot prove the meaning of a sentence, a negation, or the attribution of every fact in a multi-source answer. Retain the answer text and missing spans for review. Keep any later adjudication separate from this score.

Reconstruct the search from the saved PostgreSQL orders and the cross-encoder scores for both candidate pools. Validate permissions and editions against the public sources, including rows omitted at the candidate cut. An inaccessible passage, changed input, missing exact model response or incomplete run blocks publication of a score. A provider failure is not a policy refusal. The capture tool records completed responses incrementally and can resume. Report response counts, token usage, median time to first text and median and p95 generation duration for saved completions. These model timings exclude search, deliberate pacing and offline playback.

## Reproduce the checks

After installing the locked dependencies, run the following without credentials or a database.

```sh
make transfer-plan
```

The expected SHA-256 of `questions.json` with LF line endings is `81d8f382518722727fa62b4f2f16754ba512c002dbc27a9d26ddbc90077dea09`. The [registration check](../../../apps/api/src/citevault/evaluation/transfer/protocol.py) checks all 44 cases, the pairs, the labeled text and disjointness. The study records live separately from default reader fixtures. On a checkout containing those records, use `make transfer` to replay and compare the answers and scores locally.

### Recording the first run

Only the study maintainer needs this step. The two `--live` commands send synthetic questions or selected public passages to Google, consuming provider quota. Follow the [provider precautions](../../fixtures/README.md#private-developer-mode) before opting in. The `search` step reads the isolated study database with the application role. It cannot accept `--live`. Run from the repository root on the registration revision.

```sh
make models study
uv run --frozen --directory apps/api python -m citevault.evaluation.transfer.capture vectors --live
CITEVAULT_DB_NAME=citevault_study uv run --frozen --directory apps/api python -m citevault.evaluation.transfer.capture search
uv run --frozen --directory apps/api python -m citevault.evaluation.transfer.capture answers --live
uv run --frozen --directory apps/api python -m citevault.evaluation.transfer --write
make transfer
```

Keep the first readings and scores unchanged. If an error is discovered after looking at the results, document it together with any subsequent experiment.
