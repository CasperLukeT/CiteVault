import { useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  BookOpen,
} from "lucide-react";
import { useEffect, useRef } from "react";
import {
  examples,
  fetchFollowUp,
  studyTable,
  totals,
  type Example,
  type FollowUp,
  type QuestionRow,
  type Reader,
} from "@/lib/follow-up";
import { people } from "@/lib/policy";
import { initialReaders, type FollowUpPosition } from "@/lib/report-navigation";
import { ResultText } from "./answer-study";
import { TableTrial } from "./table-trial";
import {
  CopyCaseLink,
  SourceProof,
  type BenchmarkSource,
} from "./report-proof";
import "./follow-up.css";

const protocol =
  "https://github.com/CasperLukeT/CiteVault/tree/main/data/eval/transfer";
const labels: Record<Reader, string> = {
  assisted: "With Gemini",
  local: "Local checks",
  offline: "Offline",
  updated: "Updated",
  extraction: "First match",
};
const description: Record<Reader, string> = {
  assisted:
    "Gemini drafts an answer if the sources match closely enough. Choose Local checks to see how the same passages work without Gemini.",
  local:
    "CiteVault applies its own rules to the same passages, without asking Gemini to write an answer.",
  offline:
    "The original offline version searches by keyword and reorders matches. It never calls Gemini.",
  updated:
    "The revised offline version checks the wording and which row of a table applies.",
  extraction: "CiteVault quotes the first close match in each policy version.",
};
const highlights = [
  ["laptop-lock", "Laptop or phone"],
  ["small-order", "Change the role"],
  ["office-overlap", "A missed answer"],
] as const;
const offlineHighlights = [
  highlights[0],
  ["small-order", "One cent more"],
  ["short-notice", "24-hour notice"],
  ["moving-address", "Moving address"],
] as const;
// Keep the full question in the decision panel and the picker readable on a phone.
const topics: Record<string, string> = {
  "hire-car": "Rental car cap",
  "ground-fares": "Local transport",
  "booking-credit": "Fare credits",
  "companion-ticket": "Extra ticket",
  "conference-meals": "Included meals",
  "travel-tax": "Travel tax",
  "laptop-lock": "Screen lock",
  "return-shipping": "Device return",
  "supplier-drive": "Supplier drive",
  "loan-files": "Loan laptop",
  agreement: "Work agreement",
  "office-overlap": "Meeting hours",
  "moving-address": "New address",
  "unused-expenses": "Carryover",
  "double-claim": "Double claims",
  "moving-leave": "Moving home",
  "family-leave": "Bereavement",
  "short-notice": "Late changes",
  "tenure-date": "Leave accrual",
  "long-service": "Long service",
  "portal-outage": "Portal outage",
  "missed-target": "Late response",
  "support-hours": "Support hours",
  "rollback-authority": "Rollback",
  "urgent-release": "Urgent fixes",
  "release-artifacts": "Release ticket",
  "renewal-value": "Renewals",
  "order-splitting": "Split orders",
  "small-order": "$1,000 order",
  "review-signoff": "Review sign-off",
  "lost-evidence": "Lost evidence",
  "officer-conflict": "Duty officer",
};
interface Props {
  position: FollowUpPosition | undefined;
  select: (position: FollowUpPosition) => void;
  open: (e: BenchmarkSource) => void;
}

function Overview({
  study,
  items,
  offline,
}: {
  study: FollowUp;
  items: Example[];
  offline: boolean;
}) {
  const first = totals(items, offline ? "offline" : "local");
  const second = totals(items, offline ? "updated" : "assisted");
  const wording = totals(items, "wording");
  const n = study.pairs.length;
  return (
    <header className="follow-header">
      <div>
        <p className="eyebrow">
          {study.rows.length} new cases ·{" "}
          {offline ? "Offline recheck" : "First run"}
        </p>
        <h2>
          {offline ? "What did the fix cost?" : "When should CiteVault say no?"}
        </h2>
        {offline ? (
          <p>
            The wording check prevented {wording.refused - first.refused}{" "}
            unsupported answers and withheld {first.complete - wording.complete}{" "}
            correct ones. Reading table ranges answered{" "}
            {second.complete - wording.complete} other questions. Both changes
            used known cases and the same passages.
          </p>
        ) : (
          <p>
            The policies covered {items.length} questions and left {n}{" "}
            unanswered. With the same sources, adding Gemini produced{" "}
            {second.complete - first.complete} more complete answers. It also
            avoided {second.refused - first.refused} unsupported answers. See
            how one word can change the answer below.
          </p>
        )}
      </div>
      <table
        className="follow-totals"
        aria-label="Answers with the same search results"
      >
        <thead>
          <tr>
            <th scope="col">Version</th>
            <th scope="col">Complete</th>
            <th scope="col">Correct refusals</th>
            <th scope="col">Both right</th>
          </tr>
        </thead>
        <tbody>
          {[
            { score: first, label: offline ? "Original" : labels.local },
            ...(offline ? [{ score: wording, label: "Wording" }] : []),
            {
              score: second,
              label: offline ? "+ Ranges" : labels.assisted,
            },
          ].map(({ score, label }) => {
            return (
              <tr key={label}>
                <th scope="row">{label}</th>
                <td>
                  {score.complete}
                  <span>/{items.length}</span>
                </td>
                <td>
                  {score.refused}
                  <span>/{n}</span>
                </td>
                <td>
                  {score.pairs}
                  <span>/{n}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
        <caption>
          “Both right” requires a complete answer and a correct refusal on a
          related question.
        </caption>
      </table>
    </header>
  );
}

// Only call out a short edit. Long, differently worded questions are easier to read unmarked.
function highlightEdit(text: string, other?: string) {
  if (!other || text === other) return text;
  const left = text.split(" "),
    right = other.split(" ");
  let start = 0,
    shared = 0;
  while (start < left.length && left[start] === right[start]) start++;
  while (
    shared < Math.min(left.length, right.length) - start &&
    left.at(-shared - 1) === right.at(-shared - 1)
  )
    shared++;
  const length = left.length - shared - start;
  if (!length || length > 3 || start + shared < 4) return text;
  return (
    <>
      {left.slice(0, start).join(" ")}{" "}
      <mark>{left.slice(start, start + length).join(" ")}</mark>{" "}
      {left.slice(start + length).join(" ")}
    </>
  );
}

function Decision({
  row,
  other,
  study,
  reader,
  open,
}: {
  row: QuestionRow;
  other: QuestionRow | undefined;
  study: FollowUp;
  reader: Reader;
  open: Props["open"];
}) {
  const supported = row.requires.length > 0;
  const score = row[reader];
  const access = other && other.persona !== row.persona;
  const prompt = row.request.question;
  const stop = reader === "assisted" && row.gate === "weak";
  const scope = row.request.scope;
  const edition =
    scope?.mode === "compare"
      ? "v" + scope.earlier + " and v" + scope.later
      : scope?.mode === "version"
        ? "v" + scope.version
        : "Current policies";
  return (
    <section
      className="follow-decision"
      aria-label={supported ? "Supported question" : "Refusal check"}
    >
      <div className="follow-condition">
        <strong>{people[row.persona]}</strong>
        <span>{edition}</span>
      </div>
      <h3>{highlightEdit(prompt, other?.request.question)}</h3>
      <p className="follow-expected">
        {supported
          ? "The policy gives an answer."
          : access
            ? "This role cannot read the required policy."
            : "The handbook has no rule for this request."}
      </p>
      <div className="follow-answer">
        <ResultText study={study} score={score} open={open} />
      </div>
      {stop && (
        <p className="follow-stop">
          No model call.{" "}
          {supported && row.hybrid_complete
            ? "Search found the evidence. "
            : ""}
          {row.scores.length > 1 ? "The best scores (" : "The best score ("}
          {row.scores.map((value) => value.toFixed(5)).join(" and ")}) fell
          below {study.threshold}.
        </p>
      )}
      {score.outcome === "overreach" && (
        <p className="follow-stop">
          The citation is real, but it does not support this request. Open the
          reference to see what the rule covers.
        </p>
      )}
      {reader === "updated" && row.extract_gap && (
        <div className="follow-withheld">
          <p>
            {row.extract_gap.split_across_sentences
              ? "The sentence with the answer does not mention "
              : "No wording match for "}
            <strong>
              {row.extract_gap.terms.map((t) => "“" + t + "”").join(", ")}
            </strong>
            .{" "}
            {supported
              ? "The first answer passed. The new check missed it."
              : "The first answer applied a different rule."}
          </p>
          <details className="follow-answer">
            <summary>Inspect the original answer</summary>
            <ResultText study={study} score={row.offline} open={open} />
          </details>
        </div>
      )}
    </section>
  );
}

function Sources({
  item,
  study,
  open,
}: {
  item: QuestionRow;
  study: FollowUp;
  open: Props["open"];
}) {
  return (
    <details className="follow-sources">
      <summary>
        <BookOpen size={16} /> Required evidence ({item.requires.length})
        <ChevronRight size={16} />
      </summary>
      <p>
        These passages were specified before the run. Each number is the
        position of the whole section in the first five results. Lower is
        better.{" "}
        {item.request.scope?.mode === "compare" &&
          "The list alternates between editions."}
      </p>
      {item.requires.map(({ any_of, section_ranks, neighbor }, i) => {
        const key = any_of[0];
        const source = key ? study.citations[key] : undefined;
        return (
          source && (
            <section
              key={key}
              className="follow-section"
              aria-label={"Required passage " + (i + 1)}
            >
              <SourceProof evidence={{ source, index: i + 1 }} open={open} />
              <dl className="follow-ranks" aria-label="Section positions">
                {(
                  [
                    ["keyword", "Full text"],
                    ["vector", "Vector"],
                    ["fusion", "Fusion"],
                    ["hybrid", "Fusion + reranker"],
                  ] as const
                ).map(([method, label]) => (
                  <div key={method}>
                    <dt>{label}</dt>
                    <dd>{section_ranks[method] ?? "Outside top 5"}</dd>
                  </div>
                ))}
              </dl>
              {neighbor && (
                <aside className="follow-neighbor">
                  <h4>A different row led this section</h4>
                  <p>
                    Hybrid search with reranking favored the row below.
                    Including the rest of the section added the correct row to
                    the results.
                  </p>
                  <SourceProof
                    evidence={{ source: neighbor, index: 1 }}
                    open={open}
                    purpose="Leading passage"
                  />
                </aside>
              )}
            </section>
          )
        );
      })}
    </details>
  );
}

function Questions({
  study,
  position,
  select,
  open,
}: Props & { study: FollowUp }) {
  const panel = useRef<HTMLDivElement>(null);
  const linked = useRef(Boolean(position));
  useEffect(() => {
    if (!linked.current || !window.matchMedia("(max-width: 760px)").matches)
      return;
    const frame = requestAnimationFrame(() =>
      panel.current?.scrollIntoView({ block: "start" }),
    );
    return () => cancelAnimationFrame(frame);
  }, []);
  const items = examples(study);
  const wanted = position?.id ?? highlights[0][0];
  const index = items.findIndex((x) => x.item.id === wanted);
  const selected = items[Math.max(index, 0)];
  if (!selected) return <p role="alert">No questions available.</p>;
  const { item, control } = selected;
  const reader = position?.reader ?? "assisted";
  const offline = reader === "offline" || reader === "updated";
  const switchTopic = (id?: string) => {
    if (!id) return;
    select({ id, reader });
    panel.current?.scrollIntoView({ block: "start" });
  };
  const keyword = items.filter((x) => x.item.keyword_complete).length;
  const hybrid = items.filter((x) => x.item.hybrid_complete).length;
  const usage = study.usage;
  const pairScore = totals(items, reader);
  const bands = reader === "updated" ? studyTable(item, study) : undefined;
  const n = study.pairs.length;
  return (
    <section className="follow">
      <Overview study={study} items={items} offline={offline} />
      <div className="follow-workbench" ref={panel}>
        <div className="follow-paths">
          {(offline ? offlineHighlights : highlights).map(([id, label]) => (
            <button
              key={id}
              onClick={() => switchTopic(id)}
              aria-pressed={id === item.id}
            >
              {label}
              <ArrowRight size={14} />
            </button>
          ))}
          <CopyCaseLink
            key={item.id + reader}
            target={{ id: item.id, reader }}
          />
        </div>
        <div className="follow-controls">
          <div className="follow-picker">
            <button
              aria-label="Previous topic"
              disabled={index <= 0}
              onClick={() => switchTopic(items[index - 1]?.item.id)}
            >
              <ChevronLeft size={17} />
            </button>
            <select
              aria-label="Choose a topic"
              value={item.id}
              onChange={(event) => switchTopic(event.target.value)}
            >
              {items.map(({ item: example }, i) => (
                <option value={example.id} key={example.id}>
                  {i + 1}. {topics[example.id] ?? example.request.question}
                </option>
              ))}
            </select>
            <button
              aria-label="Next topic"
              disabled={index >= items.length - 1}
              onClick={() => switchTopic(items[index + 1]?.item.id)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
          <div
            className="follow-readers"
            role="group"
            aria-label="Answer method"
          >
            {initialReaders.map((key) => (
              <button
                key={key}
                aria-pressed={key === "offline" ? offline : reader === key}
                onClick={() =>
                  select({
                    id: item.id,
                    reader: key === "offline" ? "updated" : key,
                  })
                }
              >
                {labels[key]}
              </button>
            ))}
          </div>
        </div>
        {index < 0 && (
          <p role="status">
            We couldn’t find that topic. Pick another question from the list.
          </p>
        )}
        <div
          className={offline ? "follow-revision" : "follow-outcome"}
          aria-live="polite"
        >
          {offline ? (
            <div
              className="follow-readers"
              role="group"
              aria-label="Offline version"
            >
              {(["offline", "updated"] as const).map((key) => (
                <button
                  key={key}
                  aria-pressed={reader === key}
                  onClick={() => select({ id: item.id, reader: key })}
                >
                  {key === "offline" ? "First run" : "After update"}
                </button>
              ))}
            </div>
          ) : (
            <p>{description[reader]}</p>
          )}
          {offline && <p className="revision-note">{description[reader]}</p>}
          <span>
            {pairScore.complete}/{items.length} complete · {pairScore.refused}/
            {n} correct refusals
          </span>
        </div>
        {bands && item.table && (
          <TableTrial
            key={"trial-" + item.id}
            point={item.table.point}
            bands={bands}
            open={open}
          />
        )}
        <div className="follow-spread" key={reader + item.id}>
          <Decision
            study={study}
            row={item}
            other={control}
            reader={reader}
            open={open}
          />
          {control ? (
            <Decision
              study={study}
              row={control}
              other={item}
              reader={reader}
              open={open}
            />
          ) : (
            <section className="follow-targets">
              <h3>What the answer needs</h3>
              <p>
                We check for each fact and its source. A valid answer with
                different wording can fail this test.
              </p>
              <ul>
                {item.requires.map(({ facts, any_of }) => (
                  <li key={any_of[0]}>{facts.join(" · ")}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
        <Sources key={item.id} item={item} study={study} open={open} />
      </div>
      <footer className="follow-notes">
        <div>
          <h3>What changed?</h3>
          <p>
            Full-text search found every required passage for {keyword}/
            {items.length} questions. Reranked hybrid search reached {hybrid}/
            {items.length}. The new labels cover different facts from the first
            study, in the same fictional policies. The author knew the handbook.
            There was no independent human scoring.
          </p>
          <a href={protocol}>
            Read the protocol and the results <ArrowUpRight size={14} />
          </a>
        </div>
        {offline ? (
          <div>
            <h3>Where can it go wrong?</h3>
            <p>
              A wording check can miss rules split across sentences. The range
              check covers two table formats. It needs every row, both policy
              conditions and one clear value. Other formats still need review.
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              <a href={protocol.replace("/transfer", "/intervals")}>
                Check the 84 boundary cases <ArrowUpRight size={14} />
              </a>
              <a href={protocol.replace("/tree/", "/blob/") + "/reader.json"}>
                Recheck {study.update_id.slice(0, 12)}{" "}
                <ArrowUpRight size={14} />
              </a>
            </div>
          </div>
        ) : (
          <div>
            <h3>What did generation cost?</h3>
            <p>
              {usage.responses} recorded completions ·{" "}
              {usage.tokens.toLocaleString("en-US")} tokens. Successful calls
              took {(usage.duration_ms_median / 1000).toFixed(2)} s at the
              median and {(usage.duration_ms_p95 / 1000).toFixed(2)} s at p95.
              This excludes retrieval, pacing and failed attempts. Opening a
              case here makes no model call.
            </p>
            <a href={protocol.replace("/tree/", "/blob/") + "/results.json"}>
              Run {study.run_id.slice(0, 12)} <ArrowUpRight size={14} />
            </a>
          </div>
        )}
      </footer>
    </section>
  );
}

export function FollowUpStudy(props: Props) {
  const query = useQuery({
    queryKey: ["follow-up"],
    queryFn: ({ signal }) => fetchFollowUp(signal),
    staleTime: Infinity,
    retry: false,
  });
  if (query.isError)
    return (
      <div role="alert" className="loading">
        The follow-up results could not be verified.
        <button className="text-link" onClick={() => void query.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!query.data)
    return (
      <div className="loading" role="status">
        Opening the new questions…
      </div>
    );
  return <Questions {...props} study={query.data} />;
}
