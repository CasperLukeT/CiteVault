"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  CornerUpLeft,
  ChevronRight,
  ScanSearch,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { people, replay, type Answer, type Evidence } from "@/lib/policy";
import type { Inspection, SearchTrace } from "@/lib/stream";
import { focusTrigger, useModal } from "@/lib/dialog";
import { Inspector } from "./inspector";
import "./retrieval.css";

type Search = SearchTrace["ranking"][number];
type Candidate = Search["passages"][number];
type Passage = Pick<Evidence, "source" | "excerpt">;
type Tab = "All passages" | "In context" | "Outside cut";

function citation(result: Answer, hit: Candidate) {
  return result.evidence.find(
    (e) => e.source.passage_id === hit.source.passage_id,
  );
}

function stage(hit: Candidate, index: number | undefined) {
  if (index) return "Cited [" + index + "]";
  if (hit.selected === "direct") return "Section match";
  if (hit.selected === "sibling") return "Same section";
  return hit.rerank_rank === null ? "Outside cut" : "Not selected";
}

function snippet(hit: Candidate) {
  const { source, window: part } = hit;
  const { kind, content } = source;
  if (kind === "table_row") {
    const first = content.split(" | ", 1)[0] ?? "";
    const sep = first.indexOf(": ");
    if (sep > 0 && sep + 2 < first.length) return first.slice(sep + 2);
  }
  const points = Array.from(content);
  const start = part?.start ?? 0;
  const piece = points.slice(start, part?.end);
  return (
    (start ? "…" : "") +
    (piece.length > 78
      ? piece.slice(0, 76).join("").trimEnd() + "…"
      : piece.join(""))
  );
}

function PassageText({ hit }: { hit: Candidate }) {
  const [whole, setWhole] = useState(false);
  const { source, window: part } = hit;
  if (!part) return <p className="hit-copy">{source.content}</p>;
  const points = Array.from(source.content);
  const excerpt = points.slice(part.start, part.end).join("");
  return (
    <>
      <div className="hit-window">
        {part.count > 1 && (
          <>
            <strong>
              Best match · part {part.index} of {part.count}
            </strong>
            <p>
              Overlapping parts were scored separately. The highest score ranked
              the whole passage.
            </p>
          </>
        )}
        {!part.label_included && (
          <p>
            The policy title and heading were too long to include in scoring.
          </p>
        )}
        {part.count > 1 && (
          <button
            className="text-link"
            type="button"
            aria-expanded={whole}
            onClick={() => setWhole(!whole)}
          >
            {whole ? "Show best match only" : "Show full passage"}
            <ChevronRight size={14} />
          </button>
        )}
      </div>
      <p className="hit-copy">
        {whole ? points.slice(0, part.start).join("") : part.start > 0 && "…"}
        <mark>{excerpt}</mark>
        {whole
          ? points.slice(part.end).join("")
          : part.end < points.length && "…"}
      </p>
    </>
  );
}

function Movement({ hit }: { hit: Candidate }) {
  if (hit.rrf_rank === null || hit.rerank_rank === null) return null;
  const n = hit.rrf_rank - hit.rerank_rank;
  if (!n) return null;
  const Icon = n > 0 ? ArrowUp : ArrowDown;
  return (
    <span className={"movement " + (n > 0 ? "gain" : "loss")}>
      <Icon size={12} />
      <span className="sr-only">{n > 0 ? "Up " : "Down "}</span>
      {Math.abs(n)}
    </span>
  );
}

function Scores({
  hit,
  answer,
  open,
  leader,
  focus,
}: {
  hit: Candidate;
  answer: Answer;
  open: (passage: Passage) => void;
  leader: Candidate | undefined;
  focus: (candidate: Candidate) => void;
}) {
  const source = hit.source;
  const doc = source.document;
  const ref = citation(answer, hit);
  const scores = [
    ["FTS score", source.fts_score],
    ["Vector similarity", source.dense_score],
    ["Fusion score", hit.rrf_score],
    ["Reranker", hit.rerank_score],
  ] as const;
  return (
    <div className="hit-card">
      <div className="hit-head">
        <span className={hit.selected ? "included" : ""}>
          {hit.selected && <Check size={14} />}
          {stage(hit, ref?.index)}
        </span>
        <span>
          {doc.code} · v{doc.version}
        </span>
      </div>
      <h3>{doc.title}</h3>
      <span className="hit-location">
        § {source.section_path.split("~")[0]} · {source.heading}
      </span>
      <PassageText key={source.passage_id} hit={hit} />
      <button
        className="text-link hit-open"
        aria-haspopup="dialog"
        onClick={focusTrigger(() => open(ref ?? { source }))}
      >
        Inspect in {doc.source_type === "pdf" ? "PDF" : "Markdown"}
        <ArrowUpRight size={16} />
      </button>
      <div className="hit-rule">
        <p>
          {hit.selected === "sibling"
            ? "Another passage brought this section into context. Keeping the full section also included this " +
              (source.kind === "table_row" ? "row." : "paragraph.")
            : hit.selected === "direct"
              ? "This was the highest reranked passage in one of the selected sections."
              : hit.rerank_rank === null
                ? "This passage fell below the candidate cut before reranking."
                : "Other sections ranked higher. This passage stayed outside the final context."}
        </p>
        {leader && (
          <button
            className="text-link section-leader"
            onClick={() => focus(leader)}
          >
            <CornerUpLeft size={14} /> Show the section match
          </button>
        )}
        <dl className="score-list">
          {scores.map(([key, score]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd className="numeric">{score?.toFixed(4) ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <small>
          Each score has its own scale. None measures the probability that the
          answer is correct.
        </small>
      </div>
    </div>
  );
}

function EditionTable({
  branch,
  inspection,
  open,
}: {
  branch: Search;
  inspection: Inspection;
  open: (passage: Passage) => void;
}) {
  const { result, trace } = inspection;
  const [filter, setFilter] = useState<Tab>("All passages");
  const [focused, setFocused] = useState("");
  const card = useRef<HTMLElement>(null);
  const rows = branch.passages.toSorted(
    (a, b) => (a.rerank_rank ?? Infinity) - (b.rerank_rank ?? Infinity),
  );
  const candidates = rows.filter((h) => h.rrf_rank !== null);
  const ranked = candidates.filter((h) => h.rerank_rank !== null);
  const direct = rows.filter((h) => h.selected === "direct");
  const kept = rows.filter((h) => h.selected !== null);
  const removed = candidates.filter((h) => h.rerank_rank === null);
  const choices = {
    "All passages": rows,
    "In context": kept,
    "Outside cut": removed,
  } satisfies Record<Tab, Candidate[]>;
  const list = choices[filter];
  const selected =
    list.find((h) => h.source.passage_id === focused) ??
    list.find((h) => citation(result, h)) ??
    list[0];
  const leader =
    selected?.selected === "sibling"
      ? list.find(
          (h) =>
            h.selected === "direct" &&
            h.source.section_id === selected.source.section_id,
        )
      : undefined;
  const steps = [
    [candidates.length, "Unique matches"],
    [ranked.length, "Reranked"],
    [direct.length, "Sections"],
    [kept.length, "In context"],
  ] as const;
  function show(hit: Candidate) {
    setFocused(hit.source.passage_id);
    if (matchMedia("(max-width: 800px)").matches) {
      card.current?.focus({ preventScroll: true });
      card.current?.scrollIntoView({ block: "start" });
    }
  }
  function focusLead(hit: Candidate) {
    setFocused(hit.source.passage_id);
    const button = document.getElementById("passage-" + hit.source.passage_id);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest" });
  }
  if (branch.omitted)
    return (
      <p className="trace-empty">
        This edition was deliberately left out before retrieval. No passages
        were scored or cited.
      </p>
    );
  if (!rows.length)
    return (
      <p className="trace-empty">There were no matches within this scope.</p>
    );
  return (
    <>
      <ol className="trace-steps">
        {steps.map(([n, label]) => (
          <li key={label}>
            <strong className="numeric">{n}</strong> {label}
          </li>
        ))}
      </ol>
      <div className="trace-split">
        <div className="rankings">
          <div
            className="trace-pills"
            role="group"
            aria-label="Filter passages"
          >
            {(["All passages", "In context", "Outside cut"] as const).map(
              (f) => (
                <button
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f);
                    setFocused("");
                  }}
                >
                  {f} <span>{choices[f].length}</span>
                </button>
              ),
            )}
          </div>
          {list.length ? (
            <div
              className="trace-rows"
              role="region"
              aria-label="Ranked passages"
              tabIndex={0}
              key={filter}
            >
              <table>
                <caption className="sr-only">
                  Ranks before and after the local reranker. The arrow shows the
                  move from fusion to final rank.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Passage</th>
                    <th scope="col" title="Full-text search rank">
                      FTS<span> rank</span>
                    </th>
                    <th scope="col">Vector</th>
                    <th scope="col">RRF</th>
                    <th scope="col">Final</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((h) => {
                    const s = h.source;
                    const selectedRow = h === selected;
                    return (
                      <tr
                        key={s.passage_id}
                        className={selectedRow ? "trace-active" : ""}
                      >
                        <th scope="row">
                          <button
                            id={"passage-" + s.passage_id}
                            aria-pressed={selectedRow}
                            onClick={() => show(h)}
                          >
                            <strong title={s.content}>
                              {citation(result, h)?.excerpt ?? snippet(h)}
                            </strong>
                            <span className="passage-location">
                              <span>
                                {s.document.code} · §{" "}
                                {s.section_path.split("~")[0]} ·{" "}
                                {Number(s.section_path.split("~")[1] ?? 0) +
                                  s.ordinal +
                                  1}
                              </span>
                              <span className={h.selected ? "included" : ""}>
                                {stage(h, citation(result, h)?.index)}
                              </span>
                            </span>
                          </button>
                        </th>
                        <td>{h.fts_rank ?? "—"}</td>
                        <td>{h.dense_rank ?? "—"}</td>
                        <td>{h.rrf_rank ?? "—"}</td>
                        <td>
                          <span className="final-rank">
                            {h.rerank_rank ?? "—"}
                            <Movement hit={h} />
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="trace-empty">
              {filter === "Outside cut"
                ? "All matches fit within the reranking budget."
                : "No passages match this filter."}
            </p>
          )}
          <p className="trace-method">
            {trace.embedding !== "unavailable"
              ? "Reciprocal rank fusion (RRF, k = 60) combines PostgreSQL full-text search (FTS) with vector search."
              : "No stored vector matches this question. Only PostgreSQL full-text search (FTS) contributed to fusion."}{" "}
            FlashRank reorders up to {trace.limit} passages per search. Arrows
            show the change from RRF to final rank. We keep up to{" "}
            {trace.sections_per_search} full sections.
          </p>
        </div>
        <section
          className="trace-card"
          ref={card}
          aria-label="Passage details"
          tabIndex={-1}
        >
          {selected && (
            <Scores
              hit={selected}
              answer={result}
              open={open}
              leader={leader}
              focus={focusLead}
            />
          )}
        </section>
      </div>
    </>
  );
}

export default function Retrieval({
  inspection,
  question,
  close,
}: {
  inspection: Inspection;
  question: string;
  close: () => void;
}) {
  const { trace, durations } = inspection;
  const [index, setIndex] = useState(trace.ranking.length - 1);
  const branch = trace.ranking[index];
  const [match, setMatch] = useState<Passage>();
  const modal = useModal();
  const viewer = useRef<HTMLDialogElement>(null);
  function dismiss() {
    modal.current?.close();
    close();
  }
  return (
    <dialog
      className="trace-modal"
      aria-label="Retrieval X-Ray"
      ref={modal}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        dismiss();
      }}
    >
      <header className="trace-heading">
        <div>
          <ScanSearch size={18} />
          Retrieval X-Ray<span>{people[trace.persona]}</span>
        </div>
        <button
          className="icon"
          aria-label="Close retrieval details"
          onClick={dismiss}
        >
          <X size={20} />
        </button>
      </header>
      <div className="trace-body">
        <div className="trace-title">
          <h2>{question}</h2>
          <div className="trace-editions">
            {trace.ranking.map((b, i) => (
              <button
                key={b.version}
                aria-pressed={index === i}
                onClick={() => setIndex(i)}
              >
                {b.version === null
                  ? "Current policies"
                  : "Version " + b.version}
                {b.omitted ? " · Removed" : ""}
              </button>
            ))}
          </div>
        </div>
        {branch && (
          <EditionTable
            key={index}
            branch={branch}
            inspection={inspection}
            open={(e) => {
              setMatch(e);
              viewer.current?.showModal();
            }}
          />
        )}
        <footer className="trace-note">
          <span>
            PostgreSQL row security · {people[trace.persona]} ·{" "}
            {replay ? "Recorded search" : "Local session"}
          </span>
          <span>
            {trace.embedding === "recorded"
              ? "Recorded Gemini embedding"
              : trace.embedding === "live"
                ? "Live Gemini embedding"
                : "Keyword search"}
            <ChevronRight size={13} />
            RRF
            <ChevronRight size={13} />
            FlashRank
            <ChevronRight size={13} />
            Full sections
          </span>
          {durations && (
            <span>
              {Object.entries(durations)
                .map(
                  ([name, value]) =>
                    name + " " + (value < 1 ? "<1" : Math.round(value)) + " ms",
                )
                .join("  ·  ")}
            </span>
          )}
          {inspection.traceId && (
            <span className="trace-id">
              Trace ID <code>{inspection.traceId}</code>
            </span>
          )}
        </footer>
      </div>
      <dialog
        ref={viewer}
        aria-label="Search source"
        className="source-modal"
        onClose={() => setMatch(undefined)}
      >
        {match && (
          <Inspector
            key={match.source.passage_id}
            selection={{
              doc: match.source.document,
              match: inspection.result.evidence.some(
                (e) => e.source.passage_id === match.source.passage_id,
              )
                ? match
                : { ...match, purpose: "Search match" },
            }}
            backLabel="Back to retrieval"
            expanded
            close={() => viewer.current?.close()}
            onExpand={() => viewer.current?.close()}
          />
        )}
      </dialog>
    </dialog>
  );
}
