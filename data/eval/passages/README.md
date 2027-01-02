# When the rule is the last line

**The rental cap is USD 125 per job for the lab camera and USD 240 for the field recorder.** Both paragraphs begin with the same instructions. The old 256-token reranker received identical inputs for them and preferred a third passage about collection. Splitting only the scoring input found the recorder limit. PostgreSQL also found it without a model.

[Open the test file](receipt-last-with.md) · [Read the 12 rules and controls](../../../apps/api/src/citevault/evaluation/passages/inputs.py) · [Inspect the scorer](../../../apps/api/src/citevault/adapters/llm/windows.py)

![CiteVault shows the matching sentence and highlights the last line of the full Markdown paragraph in the selected edition.](fieldwork.png)

## What improved and what it cost

The four methods saw the same SQL results. The new reader kept all 26 correct citations from the original reranker and added eight. Against PostgreSQL alone, 31 results tied. The three gains came from one mileage rule. Both losses came from a single shipping rule. A one-citation lead here is too small to establish which method works better in general. It ran 468 question–passage pairs for the 36 supported searches. A higher score can still promote the wrong instruction.

Run [`cb73588b2068`](observations.jsonl)

| Order | Right passage first | Right passage cited | Correct refusals | Pairs scored | Median rank time |
| --- | ---: | ---: | ---: | ---: | ---: |
| PostgreSQL only | 33/36 | 33/36 | 36/36 | 0 | — |
| 256 tokens | 20/36 | 26/36 | 36/36 | 108 | 89.1 ms |
| 512 tokens | 28/36 | 30/36 | 36/36 | 108 | 176.7 ms |
| Overlapping parts | 34/36 | 34/36 | 36/36 | 468 | 160.6 ms |

| Mixed paragraph | Supporting citation | Correct refusals |
| --- | ---: | ---: |
| Earlier wording check | 12/12 | 4/12 |
| Sentence check | 12/12 | 12/12 |

### Read two disagreements

- **PostgreSQL wins on outbound parcels.** In `cutoff-last-with` the reranker scored the inbound cutoff 0.9996184 and the outbound cutoff 0.9995714. The wording check withheld the inbound time. PostgreSQL put the right time first. This also happened in the middle position.
- **The model wins on mileage.** In `approver-last-with` PostgreSQL preferred the rule for corrections **up to** USD 75. The question asks who approves a correction **above** USD 75. Scoring overlapping parts put the finance lead first at all three positions.

The test counts a citation only when the exact original paragraph contains the intended sentence. These rows measure source selection, not prose quality. A lower-ranked row can still qualify if the first fails the initial word overlap test. If the chosen quotation subsequently fails the stricter wording check, the reader stops. It never uses the evaluation label to choose a different answer.

### Why test mixed paragraphs separately?

The [second example](deposit-mixed-without.md) states the deposit for daytime hire and gives a form requirement for overnight hire. All the words in the question occur somewhere. The answer does not. We combined two distractors in one paragraph for each rule, then repeated the test with the supporting sentence inserted. The two rows in the smaller table hold the search and reranking fixed.

We added the sentence check **after seeing the eight failures**. Its perfect result on these constructed cases does not establish accuracy on new text. It loses a [real match in the fictional handbook](https://casperluket.github.io/CiteVault/#results/transfer/loan-files/updated) where adjacent sentences explain what happens to files on a loan laptop. See the [earlier controls](../README.md#later-wording-check) for the cost on a second set. A sentence may contain contradictory clauses, and short forms such as “e.g.” can create a false boundary.

## Design

1. Publish 96 successive Markdown editions in one disposable PostgreSQL schema. The same worker reads each file. The employee search runs on the active edition before publication of the next. The runner checks the document ID, version, passage boundaries and section contents on every read. No vectors, API key or generated answers are used.
2. Place the fact first, in the middle or last. Use three paragraphs with the same heading. One gives a similar rule for another condition, one mentions the subject without answering, and one contains the fact. Then remove the third paragraph and rerun the search. These 72 trials reuse 12 rules. The 24 mixed trials reuse them again. Counts across positions are dependent.
3. Eight rules informed the choice of a 120-token window and 40-token overlap. The original correct pairs used 325–337 tokens. On these 24 placements, PostgreSQL and overlapping parts each cited 24 correct passages. Four further rules use dense inventory identifiers, bringing the pair to 790–801 tokens within the 1,200-character passage limit. On these 12 placements, PostgreSQL cited 9 and overlapping parts cited 10. The labels, examples and thresholds are diagnostic, with no external annotators.
4. The keyword control keeps PostgreSQL order and applies local extraction and the same wording check. It has no model score to threshold. The other arms use the same pinned MiniLM weights, section budget and 0.05 gate. One arm changes only the tokenizer limit to 512. Across the 36 supported queries, the correct and contrasting paragraphs presented identical token IDs 16 times at 256 and four times at 512.
5. The recorded timings cover local ranking and context construction for the supported three-passage searches. They exclude SQL, imports, startup, wording checks and the browser. The runner warms each method and rotates the model order. One Windows AMD64 run on CPU cannot predict deployment latency. ONNX scores can vary between machines, especially at near ties. More parts also give a distracting passage more chances to score highly.

The [boundary tests](../../../apps/api/tests/test_passage_study.py) count 88 distinct question texts against 134 shipped passages. The longest of 11,792 pairs is 91 tokens and the longest table pair is 72. These diagnostics exercise imports beyond the short handbook. A separate generated PDF test checks the final row of a 29-row expense table, its currency, period, bounding box and audience.

## Reproduce

- `make passage-check` reads the saved search order and scores. It rebuilds the documents from the input generator, checks the file digests, replays the rankings and local decisions and prints the tables. It needs the Python environment only.
- `make passage-study` repeats the imports and inference using the normal [development setup](../../../README.md) with the pinned model and disposable `citevault_test` database. It lists changed citations without replacing any published result. The [runner](../../../apps/api/src/citevault/evaluation/passages/run.py) and [replay](../../../apps/api/src/citevault/evaluation/passages/report.py) keep the two paths separate.
- To try it locally, [enable imports](../../../docs/imports.md). Publish the first example as **Fieldwork manual**, code `OP-833`, for employees. Ask “What is the field recorder rental cap?” Check the final sentence, then open **How we searched** and expand the matching part. Publish the second example as a new edition. Ask “What is the deposit for overnight Ember lift hire?” The app should offer a related passage and withhold the amount.

Each archive line corresponds to one version in generator order. Passage indices start at zero in file order. Each method records its ranked indices and scores in that order. `cited` holds the passage index or null. `paragraph_check` is the same decision before the sentence requirement. `winner` records the highest-ranked passage’s winning window as half-open Unicode offsets when it was split. The run ID covers the model revision, questions, source hashes and observations including timings.
