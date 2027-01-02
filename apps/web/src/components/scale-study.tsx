import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Check, ChevronDown, X } from "lucide-react";
import { people } from "@/lib/policy";
import { indexMethods, type ScalePosition } from "@/lib/report-navigation";
import {
  cohorts,
  comparison,
  fetchScale,
  overlap,
  type ScaleRow,
  type SearchMethod,
  type ScaleStudyData,
} from "@/lib/scale";
import { CopyCaseLink } from "./report-proof";
import "./scale.css";

const protocol =
  "https://github.com/CasperLukeT/CiteVault/tree/main/data/eval/scale";
const names = {
  exact: "Exact scan",
  off_40: "One pass",
  strict_40: "Strict · 40",
  strict_160: "Strict · 160",
  relaxed_160: "Re-sort 25",
  relaxed_160_pool_100: "Re-sort 100",
} satisfies Record<SearchMethod, string>;
const explain = {
  exact:
    "Calculate distance for every visible row. This is the reference list.",
  off_40:
    "Search the HNSW index once. Rows filtered out by permissions leave empty places.",
  strict_40:
    "Keep scanning the index in distance order until 25 visible rows are found or the scan reaches its limit.",
  strict_160:
    "Expand the search list from 40 to 160 candidates. Keep the same strict ordering.",
  relaxed_160:
    "Allow the index to visit rows slightly out of order. Sort the first 25 visible candidates by distance.",
  relaxed_160_pool_100:
    "Collect up to 100 visible candidates in relaxed order. Sort them by distance and return the closest 25.",
} satisfies Record<SearchMethod, string>;

const pct = (n: number) => (n * 100).toFixed(1) + "%";
const count = (n: number) => n.toLocaleString("en-US");
const ms = (n: number) => n.toFixed(2) + " ms";
const recall = (r: ScaleRow, k: number) => r.matched / (r.queries * k);

interface Props {
  position?: ScalePosition | undefined;
  select: (next: ScalePosition) => void;
}

function ScanPlan({ row }: { row: ScaleRow }) {
  const plan = row.example_scan;
  return (
    <details className="scan-plan">
      <summary>
        Inspect the SQL plan <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <p>
        {plan.operation} · {row.example_indexed ? "HNSW" : "Exact"} ·{" "}
        {ms(plan.execution_us / 1000)}
      </p>
      <dl>
        <div>
          <dt>Rows at the filter</dt>
          <dd>{count(plan.filtered + plan.passed)}</dd>
        </div>
        <div>
          <dt>Filtered out</dt>
          <dd>{count(plan.filtered)}</dd>
        </div>
        <div>
          <dt>Passed the filter</dt>
          <dd>{count(plan.passed)}</dd>
        </div>
        <div>
          <dt>Returned after ranking</dt>
          <dd>{row.example_ids.length}</dd>
        </div>
      </dl>
      <p>
        These counts describe the vector scan. The full query recorded{" "}
        {count(plan.buffer_hits)} shared buffer hits and{" "}
        {count(plan.buffer_reads)} reads.
      </p>
    </details>
  );
}

function FirstProbe({
  reference,
  selected,
}: {
  reference: ScaleRow;
  selected: ScaleRow;
}) {
  const { kept, missing, other } = overlap(
    reference.example_ids,
    selected.example_ids,
  );
  const total = reference.example_ids.length;
  return (
    <section className="probe-card" aria-label="One search">
      <p className="eyebrow">Query 01 · Graph 1</p>
      <h3>
        {kept.length} of {total} closest rows kept
      </h3>
      <p>
        Each number is a record in the reference list, closest first. A cross
        marks a record this search missed.
      </p>
      <ol className="probe-grid" aria-label="Exact neighbors in rank order">
        {reference.example_ids.map((id) => {
          const found = kept.includes(id);
          return (
            <li key={id} className={found ? "is-kept" : "is-missed"}>
              {found ? (
                <Check aria-hidden="true" size={13} />
              ) : (
                <X aria-hidden="true" size={13} />
              )}
              <span className="sr-only">{found ? "Kept" : "Missed"} row </span>
              {id}
            </li>
          );
        })}
      </ol>
      <div className="probe-legend">
        <span>
          <Check size={14} aria-hidden="true" />
          {kept.length} kept
        </span>
        <span>
          <X size={14} aria-hidden="true" />
          {missing.length} missed
        </span>
        <span>{selected.example_ids.length} returned</span>
      </div>
      {other.length > 0 && (
        <p className="probe-other">
          Other rows returned in their place <strong>{other.join(", ")}</strong>
        </p>
      )}
      {selected.example_ids.length === 0 && (
        <p className="probe-other">
          The index returned an empty list even though this role can see{" "}
          {count(selected.eligible)} rows.
        </p>
      )}
      <ScanPlan row={selected} />
    </section>
  );
}

function Comparison({ row, k }: { row: ScaleRow; k: number }) {
  return (
    <section className="scale-detail">
      <div className="scale-caption">
        <p className="eyebrow">Across {row.queries} searches</p>
        <h3>{names[row.method]}</h3>
        <p>{explain[row.method]}</p>
      </div>
      <dl>
        <div>
          <dt>Closest rows kept</dt>
          <dd>
            {count(row.matched)} / {count(k * row.queries)}
          </dd>
        </div>
        <div>
          <dt>All {k} correct</dt>
          <dd>
            {row.perfect} / {row.queries}
          </dd>
        </div>
        <div>
          <dt>Fewer than {k} returned</dt>
          <dd>
            {row.short} / {row.queries}
          </dd>
        </div>
        <div>
          <dt>Median time</dt>
          <dd>{ms(row.median_ms)}</dd>
        </div>
        <div>
          <dt>95th percentile</dt>
          <dd>{ms(row.p95_ms)}</dd>
        </div>
      </dl>
      <p className="graph-recall">Recall by index build</p>
      <ul className="scale-graphs">
        {row.matched_by_build.map((n, i) => (
          <li key={i}>
            <span>Build {i + 1}</span>{" "}
            <strong>
              {pct((n * row.matched_by_build.length) / (row.queries * k))}
            </strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Results({ position, select, data }: Props & { data: ScaleStudyData }) {
  const active = position ?? { role: "employee", method: "strict_40" };
  const { role, method } = active;
  const rows = indexMethods.map((key) => comparison(data, role, key));
  const reference = comparison(data, role, "exact");
  const selected = comparison(data, role, method);
  const max = Math.max(...rows.map((r) => r.median_ms));
  return (
    <section
      className="scale-study"
      aria-label="Vector search and access filters"
    >
      <header className="scale-lead">
        <div>
          <p className="eyebrow">
            Search by role · {count(data.population)} simulated records
          </p>
          <h2>Does search miss records you can see?</h2>
          <p>
            Each role can see a different share of the records. We asked for the{" "}
            {data.k} best matches within that share.
            {method === "exact" ? (
              " The exact scan checks every visible record. It gives us a reference list for the other searches."
            ) : (
              <>
                {" "}
                In the {people[role]} view, <strong>{names[method]}</strong>{" "}
                found <strong>{pct(recall(selected, data.k))}</strong> of those
                matches across all searches.
              </>
            )}{" "}
            Choose a role or a method to compare.
          </p>
        </div>
        <CopyCaseLink key={role + method} target={active} />
      </header>
      <div className="scale-roles" role="group" aria-label="Simulated access">
        {cohorts.map((id) => {
          const visible = comparison(data, id, "exact").eligible;
          return (
            <button
              key={id}
              aria-pressed={id === role}
              onClick={() => select({ role: id, method })}
            >
              <strong>{people[id]}</strong>
              <span>
                {Math.round((visible * 100) / data.population)}% visible
              </span>
            </button>
          );
        })}
      </div>
      <div className="scale-columns">
        <div>
          <h3 className="scale-heading">
            {count(selected.eligible)} of {count(data.population)} rows visible
          </h3>
          <div
            className="scale-chart"
            role="group"
            aria-label="Compare search methods"
          >
            <div className="scale-axis">
              <span>Method</span>
              <span>Kept</span>
              <span>Median</span>
            </div>
            {rows.map((r) => {
              const kept = pct(recall(r, data.k));
              return (
                <button
                  key={r.method}
                  aria-pressed={r.method === method}
                  onClick={() => select({ role, method: r.method })}
                >
                  <span>{names[r.method]}</span>
                  <span className="scale-value">
                    <i aria-hidden="true" style={{ width: kept }} />
                    <strong>{kept}</strong>
                  </span>
                  <span className="scale-value time">
                    <i
                      aria-hidden="true"
                      style={{ width: pct(r.median_ms / max) }}
                    />
                    <strong>{ms(r.median_ms)}</strong>
                  </span>
                </button>
              );
            })}
          </div>
          <p className="scale-key">
            “Kept” is the share of the {data.k} best accessible matches found
            across {data.queries} searches and {data.builds} builds of the
            index. Shorter time bars mean a faster database search.
          </p>
        </div>
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {people[role]}, {names[method]}. {pct(recall(selected, data.k))} kept.
          Median {ms(selected.median_ms)}.
        </div>
        <FirstProbe reference={reference} selected={selected} />
      </div>
      <Comparison row={selected} k={data.k} />
      <footer className="scale-limits">
        <div>
          <h3>Why keep exact search?</h3>
          <p>
            At 1% visibility, the exact scan beat every index setting that
            returned all {data.k} rows. With broader access the index saved time
            and still missed some neighbors. CiteVault keeps exact search for
            its small policy library.
          </p>
          <a href={protocol}>
            See the experiment and raw trials <ArrowUpRight size={14} />
          </a>
        </div>
        <details>
          <summary>
            How to read this test <ChevronDown size={16} />
          </summary>
          <p>
            HNSW is a graph index. It can skip rows to search faster. The
            numbers 40 and 160 set the size of its candidate list. Both re-sort
            methods use 160. PostgreSQL chose the scan plans with row security
            enabled.
          </p>
          <p>
            The numbers above measure vector ranking on perturbed copies of
            public embeddings, separate from answer quality. Warm SQL timings
            exclude document loading, the language model and network time. The
            role switch changes this chart only.
          </p>
          <p>
            PostgreSQL {data.postgres} · pgvector {data.pgvector} ·{" "}
            {data.platform} · Run {data.run_id.slice(0, 12)}
          </p>
        </details>
      </footer>
    </section>
  );
}

export function ScaleStudy(props: Props) {
  const query = useQuery({
    queryKey: ["scale"],
    queryFn: ({ signal }) => fetchScale(signal),
    staleTime: Infinity,
    retry: false,
  });
  if (query.isError)
    return (
      <div role="alert" className="loading">
        The vector search results could not be verified.
        <button className="text-link" onClick={() => void query.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!query.data)
    return (
      <div role="status" className="loading">
        Opening access filters…
      </div>
    );
  return <Results {...props} data={query.data} />;
}
