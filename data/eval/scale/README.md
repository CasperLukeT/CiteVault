# Do permissions change the best search plan?

**Keep exact ranking for the current library.** A reader with access to 134 of 13,400 rows got all 25 nearest neighbors at a median of 3.20 ms. With HNSW in strict mode and a candidate list of 40, the same reader got 25 results every time. Only **68.3%** belonged in the top 25 and the median rose to **9.43 ms**.

[Inspect the first query](https://casperluket.github.io/CiteVault/#results/scale/employee/strict_40) · [Change the role](https://casperluket.github.io/CiteVault/#results/scale/manager/relaxed_160_pool_100) · [Run `96a2eb5db531`](reader.json) · [Trial records](trials.jsonl)

At 10% visibility the trade-off changed. Re-sorting up to 100 candidates kept 2,945 of 3,000 neighbors and cut the median from 10.40 ms to 4.19 ms. At full access, a wider strict scan saved more time, yet retained only 93.9%. Whether that loss is acceptable depends on the decisions the missing rows would change.

This is a synthetic database experiment. It measures **neighbor recall**, separate from the [passage and answer scores](../README.md). The reader scopes are simulated. No source text, model requests or employee records enter the test database.

## What one missed list looks like

Take the first query in fixture order on the first graph, with Employee access. The exact nearest neighbors include rows 41, 61, 45, 3, 15 and 39. The strict scan at 40 skipped all six and returned 97, 5, 78, 32, 65 and 47 in their place. One pass returned zero rows. The wider, relaxed scan with a pool of 100 recovered all 25. [Compare the lists](https://casperluket.github.io/CiteVault/#results/scale).

The [plans for this query](trials.jsonl#L709-L714) explain the cost. The single index pass lost all 40 rows to the filter. With strict iteration at 40, the vector scan passed 25 rows and filtered out another 2,675. Re-sorting a pool of 100 passed 100 and filtered out 9,832 before the final cut. Counts are for the vector scan only, excluding internal graph visits and the row security subplans. A filtered row did not reach the reader.

## Measurements

Each row aggregates 40 query vectors on each of three graph builds, for 120 measured searches. Each search can earn at most 25 matches. **Kept** counts IDs shared with exact search under the same permissions, across 3,000 slots. Empty slots count as misses. **Perfect** counts lists with all 25 correct. **Short** counts lists that returned fewer than 25 rows. Time is PostgreSQL execution time in milliseconds.

| Visible rows | Plan | Kept | Recall@25 | Perfect | Short | p50 | p95 |
| ---: | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| 134 | `exact` | 3,000 | 100.0% | 120 | 0 | 3.20 | 4.69 |
| 134 | `off_40` | 41 | 1.4% | 0 | 120 | 1.23 | 1.75 |
| 134 | `strict_40` | 2,048 | 68.3% | 0 | 0 | 9.43 | 15.49 |
| 134 | `strict_160` | 2,177 | 72.6% | 3 | 0 | 8.51 | 13.43 |
| 134 | `relaxed_160` | 2,815 | 93.8% | 35 | 0 | 7.10 | 9.78 |
| 134 | `relaxed_160_pool_100` | 3,000 | 100.0% | 120 | 0 | 25.85 | 36.81 |
| 1,340 | `exact` | 3,000 | 100.0% | 120 | 0 | 10.40 | 14.16 |
| 1,340 | `off_40` | 447 | 14.9% | 0 | 120 | 1.49 | 2.03 |
| 1,340 | `strict_40` | 2,563 | 85.4% | 60 | 0 | 2.10 | 3.00 |
| 1,340 | `strict_160` | 2,720 | 90.7% | 76 | 0 | 2.17 | 3.19 |
| 1,340 | `relaxed_160` | 2,758 | 91.9% | 83 | 0 | 2.15 | 3.04 |
| 1,340 | `relaxed_160_pool_100` | 2,945 | 98.2% | 107 | 0 | 4.19 | 6.12 |
| 13,400 | `exact` | 3,000 | 100.0% | 120 | 0 | 78.95 | 99.09 |
| 13,400 | `off_40` | 2,740 | 91.3% | 104 | 0 | 3.75 | 4.56 |
| 13,400 | `strict_40` | 2,740 | 91.3% | 104 | 0 | 3.73 | 4.86 |
| 13,400 | `strict_160` | 2,818 | 93.9% | 110 | 0 | 3.90 | 5.07 |
| 13,400 | `relaxed_160` | 2,818 | 93.9% | 110 | 0 | 3.99 | 5.33 |
| 13,400 | `relaxed_160_pool_100` | 2,818 | 93.9% | 110 | 0 | 4.41 | 5.67 |

**Read the spread as well as the average.** With full access and `strict_160` the three graphs recovered 875, 947 and 996 neighbors out of 1,000. Re-sorting 100 added no matches in that group. With only 1% access the same re-sort recovered 3,000 of 3,000, at roughly eight times the exact median. The three builds share the same inputs. They do not provide 120 independent questions.

## Recheck without a database

With Python 3.12 and uv, run `make vector-replay` from the repository root. It regenerates the vectors locally, checks the input digest, compares all 360 exact lists to a NumPy full scan and recomputes the 18 rows in [reader.json](reader.json). It needs no model key. The [archive](trials.jsonl) stores the ordered IDs, execution time in microseconds, shared buffer counts and actual graph use for each search. Query 0 includes the plan tree for every combination of graph, role and method. Plans omit literal vectors and predicates. [Run settings](run.json) · [Reader and scorer tests](../../../apps/api/tests/test_vector_scale.py)

To repeat the measurement on your own machine, use a dedicated development checkout with the [local prerequisites](../../../README.md#run-locally) and uv.

```sh
make configure db
make vector-study
```

The runner applies the normal migrations in a new schema inside `citevault_test`, verifies the database, schema and visible IDs, then drops that schema on exit. The output goes to a new directory under `tmp/vector-study/`. The graph structure, timings and planner choices can vary. A result with zero index uses means the planner chose another path. The published run used HNSW in all 1,800 index probes and none of the 360 exact probes.

## How to reproduce the comparison

1. **Generate inputs.** [The workload](../../../apps/api/src/citevault/evaluation/scale/workload.py) orders 134 public passage embeddings by input key, including 11 repeated keys. Each of 100 synthetic documents gets a separately perturbed copy of that 768-dimensional pool. Add 0.3 times a random unit vector, normalize again and store float32 values. Use PCG64 seed 30127 for noise and 30128 for insertion order. Use the 40 distinct [follow-up query vectors](../../fixtures/transfer/embeddings.json) in key order. No relevance labels enter this comparison.
2. **Apply the access rules.** Only one document is visible to an employee, ten to a manager and all 100 to HR & Security. All are active. Visibility is enforced by the same [row-level policies](../../../apps/api/alembic/versions/0003_vectors.py) and [read transaction](../../../apps/api/src/citevault/adapters/db/session.py) used by the app. Each reader's complete visible population is checked before measurement. IDs 1–134 belong to document 1, 135–268 to document 2, and so on. The IDs are local to this experiment.
3. **Build the index.** [The database adapter](../../../apps/api/src/citevault/adapters/db/vector_lab.py) uses cosine HNSW with `m=16` and `ef_construction=64`. Each of the three independent builds used 54,894,592 bytes, on top of a 57,466,880-byte vector table. Builds took 3.39–3.54 seconds. Both sequential scans and index scans were enabled. The exact branch orders by descending similarity and ID. Index candidates order by ascending cosine distance. All branches request only passage ID and distance.
4. **Compare settings.** Start with iteration off at `ef_search=40`. [Filtering happens after the index scan](https://github.com/pgvector/pgvector/blob/v0.8.7/README.md#filtering). Compare strict iteration at 40 and 160. Then use relaxed iteration at 160 and re-sort a materialized pool of up to 25 or 100 allowed candidates, returning 25. [pgvector describes both scan orders](https://github.com/pgvector/pgvector/blob/v0.8.7/README.md#iterative-index-scans). We added the relaxed variants after seeing missed neighbors in a four-method pilot. All six were then rerun together on new graphs. This is exploratory tuning.
5. **Measure on a warm server.** [The runner](../../../apps/api/src/citevault/evaluation/scale/measure.py) warms each role and method, shuffles role and query pairs, then shuffles methods within each pair. The reader executes the query for its IDs, immediately repeats it with [EXPLAIN ANALYZE](https://www.postgresql.org/docs/17/using-explain.html) and checks that row counts agree. Timings use server execution time with buffers enabled and per-node timing off. p50 is the median and p95 is the nearest rank. These exclude planning, network traffic, API work, document joins, embedding, reranking and generation. [The scorer](../../../apps/api/src/citevault/evaluation/scale/score.py) rejects missing trials, duplicates, forbidden IDs and ambiguous cutoffs.

## Limits

The clustered copies create many close neighbors. Real documents can have a different topic distribution, and access may correlate with content. The experiment covers one model, a single local reader, warm data, three fixed access shares and no concurrent writers. The graph may differ on the same host after a rebuild. The application also joins documents and checks edition scope. Its end-to-end response time cannot be inferred from this isolated operator test. Measure the actual corpus and the downstream cost of each omission before adopting an approximate plan.
