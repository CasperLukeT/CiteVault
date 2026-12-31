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
