# Do the checks transfer to new questions?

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
