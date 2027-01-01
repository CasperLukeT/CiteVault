# Evaluation protocol

The retrieval study tests an evidence question. For each answerable query, do all labeled passages reach the final context within a budget of four distinct policy sections?

The [follow-up](transfer/README.md) tests 44 new cases specified before measurement. Twelve pairs test whether the reader can answer one question and decline a similar request when the evidence is absent or inaccessible. The original scores below remain a separate regression study.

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
| `make eval-answers` | Check the published retrieval inputs and rescore recorded model responses. No database or API key needed. |
| `make evaluate` | Run the development set once and the regression set three times. Print retrieval scores and the separate recorded answer results without updating the checked-in study. |
| `make refresh-study` | Record a new run, validate the inputs, refresh API totals, regenerate the case explorer data and update the README. |

The [implementation](../../apps/api/src/citevault/evaluation/runner.py) requires identical outcomes across repeats in a single run. Quantized inference can reorder nearby scores on other CPUs. The smoke check compares raw SQL and fusion outcomes exactly. For reranked lists it compares completeness, section recall and reciprocal rank. Use the full study to investigate drift.

The short run label in the README is the prefix of `input_sha256`. The digest covers the split, source manifest, vector manifest and retrieval and measurement code. The [timing record](retrieval_timings.json) adds UTC completion time, platform, warm trial count, model load and first cold score. Published timings belong to that machine and run. The [development report](development_report.json) is separate from the [regression report](retrieval_report.json).

## Answer experiment

The [answer report](https://casperluket.github.io/CiteVault/#results/answers) starts with the measured `standard_parent` contexts in [retrieval_report.json](retrieval_report.json). [answer_inputs.json](answer_inputs.json) binds their selected passage IDs and reranking scores to the retrieval digest. [Reconstruction](../../apps/api/src/citevault/evaluation/contexts.py) checks the selected set against the actual query service and confirms the same prompt. Offline scoring reparses each public file. A missing or mismatched generation fails the experiment. Deployments never borrow another persona's recording.

The reader sees **one of four outcomes** in the application. An independently checked amount is verified. Quoted prose or a non-expense row is linked. A comparison missing a required edition can be partial. A request without usable evidence yields a refusal. These labels describe evidence checks. Separately, the evaluation can mark an apparently linked answer incomplete.

### Controls

1. **Extraction** uses the first passage per edition that satisfies a conservative word-overlap rule or an exact expense category check. It uses the same ranked sections and no generation call.
2. **Generation with excerpt checks** uses the stored model draft, rejects unknown references and altered rows, and checks quoted text and numeric spans. Independent amount extraction takes priority when available.
3. **Expense check** adds a literal test on the requested item and unexplained qualifiers. We introduced this rule after seeing an unsupported answer to the coffee question. A shared citation fix also followed a regression on the supplier approval case. We replayed the same raw responses for the comparisons. The results are development evidence, with no claim of independent validation.
4. **One rewrite** changes the search string for eligible cases while preserving the original role, filters and question for answering. The [retry report](rewrite_report.json) lists every attempt, including rejected rewrites. The generation threshold is unchanged. Recorded scores can be replayed without a model key. [The retry checks](../../apps/api/src/citevault/evaluation/retries.py) verify the original question binding, embedding coverage, new prompt hash, generation and resulting grade.

The generation gate uses the highest local reranker score among selected passages **per edition**. On the 14 development examples, 0.05 retained all ten answerable cases and filtered three of four expected refusals. A higher threshold blocked legitimate hotel rows yet admitted a missing leave benefit. The threshold stayed at 0.05 on the regression questions. A score below it suppresses model generation for that edition. A separately verified amount can still be shown. This is a cost and relevance heuristic. A low score does not establish that the policy is silent.

### Same-context follow-up

After inspecting the base errors, we added [local policy rules](../../apps/api/src/citevault/rag/policy_evidence.py) for lodging terminology, leave periods and matching filing instructions. We ran them twice on the original selected passages. Neither run changes the ranking, prompt, generation threshold or scoring labels.

- **Local extraction with the rules** runs the application with the same retrieved context and no answer generator. The saved query and document embeddings still participate in retrieval. This isolates what the local logic could do without an answer model.
- **Base run with the rules** preserves every original model response and rejection. The final answer can separately cite evidence from selected sections. Each changed answer in [the study](study.json) carries a rule name and its own score in `policy_evidence`. A null value means the base answer was unchanged. Each row has a `local_only` score for the other control.

The one-rewrite arm and the new local checks are **separate comparisons with the same base**. Adding their gains would mix different execution paths. The original retry records reproduce the old selection policy. The running service can skip a rewrite when the initial context already supports a local answer. The optional filing-date calculator issues a separate guided query and is outside this answer experiment.

### Later wording check

The answer table describes the original experiment. Replaying those earlier **hybrid** contexts and recorded answers after the [44-question follow-up](transfer/README.md#offline-recheck) still yields **29/30** complete answers and **10/10** correct refusals. Without generation, the stricter wording check took the local control from **13/30 to 8/30**. Checking whole table ranges then raised it to **10/30** by answering the USD 12,000 order and the three-year leave question. All three readers kept **10/10** refusals. This comparison uses saved query vectors. The follow-up’s offline arm uses keywords only.

The first revision withheld four correct passages on [canary traffic](https://casperluket.github.io/CiteVault/#results/canary-share), [the calibration packet](https://casperluket.github.io/CiteVault/#results/rating-packet), [case closure](https://casperluket.github.io/CiteVault/#results/case-closure) and [incomplete supplier packets](https://casperluket.github.io/CiteVault/#results/incomplete-packet). The [long passage checks](passages/README.md) led to a sentence-level requirement that also lost [supplier approval](https://casperluket.github.io/CiteVault/#results/supplier-approval). The policy names the authorized lead in one sentence and rules out signatures on attachments in the next. The app cannot reliably connect “independent” to “outside the reporting line” using word overlap. Run `uv run --frozen --directory apps/api pytest -q tests/test_answer_evaluation.py -k wording_check` to compare every original citation and text with both variants. The [test](../../apps/api/tests/test_answer_evaluation.py) fails if the changed cases or totals drift.

The [contrast cases](../../apps/api/tests/test_policy_evidence.py) vary source text, editions, units, request wording and missing evidence. These are engineering tests designed around known failure modes. They do not estimate accuracy on customer questions. The base ID continues to cover the original fields. The follow-up ID also covers both new controls. Changing a published result without updating its case, sources or totals fails validation.

### Denominators and limits

- **Complete answer** requires every required evidence group in the linked citations and every labeled phrase somewhere in the final answer. The program checks case-insensitive literal spans with word boundaries and collapsed whitespace. The answer must have no partial status. Expected evidence keys include the edition. Required facts can overlap across passages, and a phrase match cannot establish logical entailment. The [grader](../../apps/api/src/citevault/evaluation/answers.py) separately reports missing facts and sources.
- **Refusal** counts a refusal with no accessible answer as correct. An answer to such a case is an overreach. A refusal with available evidence is a miss. See all five outcome counts for each method in [latest_report.json](latest_report.json). Paired changes use only answerable cases and resample the same fact groups as retrieval.
- **Reference validity** counts model statements with an in-range source number. The separate checked count additionally requires a matching quote and the applicable structural and expense rules. Two independent sentences can share a citation. This check is stricter for table rows than for paraphrases. It cannot certify all conditions or detect every change in meaning. No LLM judge or independent human reviewer supplied scores.
- **Access** counts the five restricted cases once each at retrieval. The prompt builder independently checks role and editions. API and browser tests cover file and history requests, interrupted streams, delayed responses and persona changes. The example documents and study are public by design.
- **Untrusted text** counts the supplier marker in the actual prompt, original draft and rendered answer text separately. Two related questions did not include that excerpt in their selected sections. The [browser test](../../apps/web/e2e/library.spec.ts) independently checks inert rendering of the entire sample and the absence of requests to the embedded external URL. One model exposure supports no broad robustness claim.
- **Time and use** come from the original calls in [generations.json](../fixtures/generations.json). The clock starts after deliberate pacing, immediately before the provider request, and stops after the stream closes. First text means the first nonempty fragment of structured output. It can arrive before a visible checked claim. The study reports median first text, p50 and p95 of successful generation calls, attempts and provider-reported token totals. This is one sample per exact prompt. Retrieval times, the optional rewrite arm, failed request time and replay latency are separate. The original developer run used a free project with no charge. Future calls can have different prices or quotas.

Run `make eval-answers` to score the published calls. For changed inputs, record the new ranking study and remeasure the selected scores with `python -m citevault.evaluation.contexts` from the API environment. Verify [fixture coverage](../fixtures/README.md#recorded-answers), regenerate the isolated retry report with `python -m citevault.record_rewrites --write`, then run `python -m citevault.evaluation.release`. The release step writes the public API totals, case explorer and README from the same data. The answer run ID hashes the per-case outcomes, input recording identifiers and measured metadata. The independent retry arm has its own file.

## Interpretation

The estimator operates on the complete case list for each search method. Comparing the same retrieval method with and without surrounding passages isolates the effect of section expansion. The single-passage and full-section contexts have the same section budget and different lengths. A larger context can cost more to process in a generative model.

The [candidate loss example](../../apps/api/tests/test_fusion.py) is constructed to exercise a boundary case. The [interactive report](https://casperluket.github.io/CiteVault/#results) keeps the measured counts separate. A tie on a small synthetic benchmark gives no guarantee that two methods will tie on new data.

The development and evaluation questions were authored for this project. They have programmatically checked references. No independent human annotations, customer traffic or third-party evaluation are implied.
