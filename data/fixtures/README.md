## Recorded search inputs

The repository includes normalized `gemini-embedding-2` vectors for the original fictional corpus and the distinct questions in the guided demo and evaluation sets. It contains no vector for a real user's request.

- `embeddings.json` records the lowercased hexadecimal input keys in sorted order, model, input format, dimensions, encoding and SHA-256 digest of the matrix.
- `embeddings.f32` stores one 768-element little-endian float32 row per key. Repeated inputs share one row. The [format](../../apps/api/src/citevault/domain/embedding.py) includes the embedding model, dimensions, input format revision and the full text sent to the model. A change to any of them invalidates the key.
- Document inputs include a code, policy title, section heading and the extracted passage. Publication state is evaluated in PostgreSQL at read time. A superseded edition retains its original vector.
- The [loader](../../apps/api/src/citevault/adapters/llm/fixtures.py) checks dimensions, key order, uniqueness, byte count, file digest and row norms. The [recording command](../../apps/api/src/citevault/record_embeddings.py) checks coverage against the public inputs. A missing guided question fails export.

From the repository root, verify coverage offline with the following command.

```sh
uv run --frozen --directory apps/api python -m citevault.record_embeddings
```

Only a maintainer updating this public dataset needs new embeddings. `--live` sends missing public inputs to Google using `CITEVAULT_GEMINI_API_KEY` and can consume provider quota. Review the data and the account's terms and billing settings before opting in. CI, demo export, evaluation and local search run without that flag. Never add private material to these fixtures.

Changing the embedding model or dimensions requires a matching schema and a fresh set of document and query vectors. Reseed an isolated database and rerun the study before publishing any results.

## Recorded answers

[generations.json](generations.json) contains responses to fictional questions. The label identifies the first example that produced a recording. Requests with identical inputs share a recording. Each entry preserves the model version, UTC start, time to first text, duration, token counts, raw structured output, character counts per streamed chunk and any failed attempts before success.

An [exact key](../../apps/api/src/citevault/rag/prompts.py) covers the original question, role, filters, evidence removal, candidate budget, embedding mode, ordered source records, text, file digests, model, instructions, generation parameters and response schema. Raw rank scores are excluded because they never enter the prompt. The source order within an edition follows document reading order. The generator code hash is recording-time provenance. Reformatting unrelated code does not invalidate an identical prompt. A missing match cannot silently borrow a nearby answer.

[rewrite/](rewrite/) keeps the separate retry arm, including its own question vectors. The second answer key includes the revised search text. The initial query, role, scope and ordered sources are still required. See the [experiment protocol](../eval/README.md#answer-experiment).

## New questions

The [follow-up](../eval/transfer/README.md) keeps its inputs in [transfer/](transfer/). There are 40 distinct query vectors, 44 role-scoped searches and 36 completed answers. The word and vector lists in `search.json` are ordered by PostgreSQL. The two score maps cover the local reranker's input with and without vectors. Both use the same document index as the original reader.

The default reader never loads these files. A follow-up question in the local app exercises the unrecorded path with the [updated wording check](../eval/transfer/README.md#offline-recheck). Use `make transfer` to replay the first measurement and the later offline revision on the original search evidence. Use `make transfer-db` to compare the saved orders and current offline answers to a fresh search without contacting Gemini.

## Private developer mode

All commands in the main README work without a key. Keep the public demo free of provider credentials. Use only a local development environment, a fictional corpus, synthetic questions and a provider project whose terms and quotas you have reviewed. Check the [Gemini API terms](https://aistudio.google.com/docs/terms) for applicable restrictions, including regional rules for client applications. Free-tier input can be reviewed or used for product improvement. Keep sensitive data out.

1. Use `make setup db seed`. Set `CITEVAULT_GEMINI_API_KEY` in the ignored root `.env`. Do not send it to the browser or a CI job.
2. To enable the optional developer search, launch `CITEVAULT_ENABLE_LIVE=true make api`. Run `make web` separately. Open [localhost](http://127.0.0.1:3000/#workspace) and check the permission box for one custom search. The checkbox resets on submission. Guided queries and the JSON endpoint stay offline. Restart the API without the flag to turn this option off.
3. Live search sends the question for embedding, may request one rewrite and sends relevant passages to the answer model. Try “What is the current monthly remote-work allowance?” and open **Check the answer**. The browser sends the permission header on that one streamed request. If it fails, **Use local search** retries offline. A new external search requires another explicit choice.

The default [daily limit](../../docs/operations.md#limits) is 12 live searches per database. Recording commands and worker embeddings are separate developer operations and do not use that budget.

Maintainers can check exact recording coverage against a clean seeded database with these offline commands. Generation fixtures are specific to selected passages. If a different CPU changes the selection, inspect the difference before replacing a recording.

```sh
uv run --frozen --directory apps/api python -m citevault.record_answers --split development
uv run --frozen --directory apps/api python -m citevault.record_answers --split evaluation
uv run --frozen --directory apps/api python -m citevault.record_answers --split guided
uv run --frozen --directory apps/api python -m citevault.record_rewrites
```

Adding `--live` to a recording command contacts Google only for missing inputs. Each success is saved before the next request. Rate limits and provider failures stop capture after bounded backoff or retry. A rerun resumes from exact matches. The commands never enable billing. Provider-side billing, if active on a developer's project, can still incur charges.
