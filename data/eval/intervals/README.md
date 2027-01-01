# When one cent changes the approver

A standard purchase of **USD 1,000.00** needs a team lead and one quote. **USD 1,000.01** needs a department head and two quotes. Both rows are authentic. Only one applies to each amount.

[Add one cent and open the row](https://casperluket.github.io/CiteVault/#results/transfer/small-order/updated) · [Change years of service](https://casperluket.github.io/CiteVault/#results/transfer/long-service/updated) · [Inspect all 84 questions and expected rows](probes.csv)

## Questions at the boundaries

We built these examples **after** the [follow-up study](../transfer/README.md#offline-recheck) exposed incorrect first matches. They are regression tests for two English table layouts in the same fictional handbook. Five question templates reuse 17 values. They cannot estimate how often a new employee or a new document would get a correct answer.

- **27 purchases.** A manager asks three ways about one cent below, exactly at and one cent above each of USD 1,000, 5,000 and 25,000. The [approval matrix](../../seed/docs/purchase-approvals-v1.pdf) uses the project total with tax and delivery. The approver must be independent of the requester.
- **16 leave requests.** An employee asks two ways about 0, 1, 2, 3, 4, 5, 6 and 15 completed years. [Annual entitlement](../../seed/docs/paid-absence-v1.pdf) uses service on January 1 for full-time staff working a complete calendar year.
- **36 questions beyond the lookup.** These include extra charges, two amounts, another currency, malformed numbers, a partial year and a break in service. The expected behavior is to withhold a standard result. A different policy process may cover the situation.
- **5 access checks.** An employee repeats five purchase questions. Only the manager and HR & Security can read this policy. The public demo contains fictional material for all three roles. Access checks run against the local database.

## Finding a row and deciding what to show

We ran each question once through the same PostgreSQL keyword search, local reranker and section expansion. The two offline readers received the same passages. The first two measurements score a leading passage. The last two score which sources reached the answer.

| Check on 43 supported questions | Result |
| --- | ---: |
| Required row ranked first in keyword search | 15/43 |
| Required row ranked first after reranking | 13/43 |
| Earlier reader cited the required row after its wording check | 0/43 |
| Current reader cited the required row, instruction and scope in order | 43/43 |

Both offline readers withheld all 36 out-of-scope answers and all five restricted ones. The selected sections already contained the needed rows. Reading each range requires more source material than taking the first match. It adds two citations to the matching row and no additional search or model call.

The [reader](../../../apps/api/src/citevault/rag/interval_evidence.py) checks for gaps, overlaps, edition changes and missing conditions. It reads limits and cell text from the passages. The accepted headings, condition text and question vocabulary are specific to these layouts. [Tests](../../../apps/api/tests/test_intervals.py) also move the first cutoff to USD 812.37 and the final leave threshold to seven years in memory. Those mutations are separate from the published PDFs and counts.

## Can a real citation still mislead?

For each of the 79 role-visible questions we supplied a **simulated draft** for every row of its table. Each draft used the exact text of a real row as both statement and quote, with the correct source number. This isolates verification from ranking. No model generated these drafts, so the counts say nothing about how often Gemini would select a wrong row.

| Submitted row | Quote and reference checks alone | With range check in both preview and final answer |
| --- | ---: | ---: |
| Matches the standard question | 43 accepted | 43 accepted |
| Other row for the same question | 113 accepted | 113 blocked |
| Any row for an out-of-scope question | 129 accepted | 129 blocked |

A matching draft proves only that the quoted row fits. The local three-citation answer has a separate completeness check. The five restricted questions never receive a simulated draft.

## Reproduce

From the repository root, follow the [development setup](../../../README.md#develop-and-reproduce-the-study). No provider key is needed.

```sh
make setup db seed
make interval-study
```

The [runner](../../../apps/api/src/citevault/evaluation/intervals.py) checks the labeled source IDs, visible role, returned citations, rejection reason and streaming behavior. It submits JSON in nine-character pieces and checks each visible claim before checking the final answer. The study uses the isolated `citevault_study` database. Initial ranking counts describe the measured run and can vary with the local reranker environment.
