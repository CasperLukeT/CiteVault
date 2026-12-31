# Evaluation protocol

The retrieval study tests an evidence question. For each answerable query, do all labeled passages reach the final context within a budget of four distinct policy sections?

## Inputs

- The development set has 14 queries, including the guided examples. Use it for thresholds and debugging.
- The evaluation set has 40 authored regression cases. It includes paraphrases, edition conflicts, role changes, missing topics and an inert supplier attachment. It is a small synthetic benchmark, and the author knows the policies.
- A case identifies a persona, explicit scope, fact group, expected behavior and evidence requirements. Each required group needs one matching entry in its `any_of` set. A label such as `remote-work/2/2.1/1` identifies family, edition, section path and zero-based passage ordinal. Ordinal zero can be a paragraph above a table.
- The validator checks every label and expected fact against parsed files, current editions and access rules. The two sets share neither fact groups nor labeled rows. Some test questions probe behavior informed by earlier demo development. No held-out population claim is made.

## Protocol

Rank 25 passages per branch per requested edition. Compare PostgreSQL `ts_rank` and `ts_rank_cd`, exact cosine distance, equal-weight reciprocal rank fusion with k = 60, and a local MiniLM cross-encoder. Each version comparison interleaves its two lists, earlier edition first, and reserves two of the four final sections for each edition.

The primary comparison is **FTS with parent sections vs. RRF top 20 with cross-encoder and parent sections**. Inspect the same contrast against dense-only retrieval. Also compare passage-only and expanded context at fixed ranking. The expanded variant includes all sibling passages in each selected section. This costs more input characters. Inspect the smaller and larger candidate pools separately.

- **Section Recall@5** averages each question's fraction of distinct required sections found in the first five unique sections. **MRR** uses the first relevant section across the retrieved list. **nDCG@5** uses binary relevance and logarithmic discounts.
- **Complete context** counts queries for which every required evidence group is present. A nearby table row can earn a section hit while missing the answer. Queries without accessible evidence are excluded from ranking and completeness denominators. They remain in the access and runtime checks.
- **Paired changes** count wins, losses and ties on the same questions. The 95% percentile interval uses 5,000 bootstrap resamples of whole fact groups, seed 417. Correlated paraphrases stay together.
- **Candidate cuts** compare standard RRF top 20, a 20-place pool reserving each branch's top two, and the full deduplicated union. A lost item was present before the cut and absent afterward. An earlier retrieval miss is a separate failure.
- **Runtime** measures SQL statements separately from candidate selection plus local scoring. The cut order rotates. One cold run precedes warm measurements. Timings exclude query embedding, text generation and network calls to a model provider. A recorded vector is an input to a fresh database query.
- **Role checks** reject unauthorized evidence returned by the database. A retrieval run alone cannot establish response correctness, abstention quality or resistance to an untrusted instruction.

The source of truth is the versioned data in this directory. Regenerate reports after changing the source files, preprocessing, labels, recorded vectors or ranking logic.

## Reproduce the comparison

Follow [local setup](../../README.md#run-locally). Run `make setup db seed` on an isolated database, then choose a command.

| Command | Work performed |
| --- | --- |
| `make eval-smoke` | Check public fixture coverage and selected database results against the released study. |
| `make evaluate` | Run the development set once and the regression set three times. Print scores without updating the checked-in study. |
| `make refresh-study` | Record a new run, validate the inputs, refresh API totals, regenerate the case explorer data and update the README. |

The [implementation](../../apps/api/src/citevault/evaluation/runner.py) requires identical outcomes across repeats in a single run. Quantized inference can reorder nearby scores on other CPUs. The smoke check compares raw SQL and fusion outcomes exactly. For reranked lists it compares completeness, section recall and reciprocal rank. Use the full study to investigate drift.

The short run label in the README is the prefix of `input_sha256`. The digest covers the split, source manifest, vector manifest and retrieval and measurement code. The [timing record](retrieval_timings.json) adds UTC completion time, platform, warm trial count, model load and first cold score. Published timings belong to that machine and run. The [development report](development_report.json) is separate from the [regression report](retrieval_report.json).

## Interpretation

The estimator operates on the complete case list for each search method. Comparing the same retrieval method with and without surrounding passages isolates the effect of section expansion. The single-passage and full-section contexts have the same section budget and different lengths. A larger context can cost more to process in a generative model.

The [candidate loss example](../../apps/api/tests/test_fusion.py) is constructed to exercise a boundary case. The [interactive report](https://casperluket.github.io/CiteVault/#results) keeps the measured counts separate. A tie on a small synthetic benchmark gives no guarantee that two methods will tie on new data.

The development and evaluation questions were authored for this project. They have programmatically checked references. No independent human annotations, customer traffic or third-party evaluation are implied.
