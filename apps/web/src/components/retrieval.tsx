"use client";

import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  ScanSearch,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { people, type Answer, type Evidence } from "@/lib/policy";
import type { Inspection, SearchTrace } from "@/lib/stream";
import { Inspector } from "./inspector";
import "./retrieval.css";

type Search = SearchTrace["ranking"][number];
type Candidate = Search["passages"][number];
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
}: {
  hit: Candidate;
  answer: Answer;
  open: (e: Evidence) => void;
}) {
  const source = hit.source;
  const doc = source.document;
  const ref = citation(answer, hit);
  const scores = [
    ["Text match", source.fts_score],
    ["Vector similarity", source.dense_score],
    ["Fusion score", hit.rrf_score],
    ["Reranker", hit.rerank_score],
  ] as const;
  return (
    <section className="hit-card" aria-label="Passage details">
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
      <p className="hit-copy">{source.content}</p>
      <button
        className="text-link hit-open"
        onClick={() => open(ref ?? { source, index: 0 })}
      >
        Inspect in {doc.source_type === "pdf" ? "PDF" : "Markdown"}
        <ArrowUpRight size={16} />
      </button>
      <div className="hit-rule">
        <p>
          {hit.selected === "sibling"
            ? "Another passage brought this section into context. Its other rows are available too."
            : hit.selected === "direct"
              ? "This was the highest reranked passage in one of the selected sections."
              : hit.rerank_rank === null
                ? "This passage fell below the candidate cut before reranking."
                : "Other sections ranked higher. This passage stayed outside the final context."}
        </p>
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
    </section>
  );
}

function EditionTable({
  branch,
  inspection,
  open,
}: {
  branch: Search;
  inspection: Inspection;
  open: (e: Evidence) => void;
}) {
  const { result, trace } = inspection;
  const [filter, setFilter] = useState<Tab>("All passages");
  const [focused, setFocused] = useState("");
  const card = useRef<HTMLDivElement>(null);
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
  const steps = [
    [candidates.length, "Unique matches"],
    [ranked.length, "Reranked"],
    [direct.length, "Sections"],
    [kept.length, "In context"],
  ] as const;
  function show(hit: Candidate) {
    setFocused(hit.source.passage_id);
    if (matchMedia("(max-width: 800px)").matches)
      card.current?.scrollIntoView({ block: "start" });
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
                    <th scope="col">Text</th>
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
                            aria-pressed={selectedRow}
                            onClick={() => show(h)}
                          >
                            <strong>
                              {s.document.code} · §{" "}
                              {s.section_path.split("~")[0]} ·{" "}
                              {Number(s.section_path.split("~")[1] ?? 0) +
                                s.ordinal +
                                1}
                            </strong>
                            <span className={h.selected ? "included" : ""}>
                              {stage(h, citation(result, h)?.index)}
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
              ? "Text and vector ranks are merged using reciprocal rank fusion (RRF, k = 60)."
              : "No stored vector matches this question. Only text search contributed to fusion."}{" "}
            FlashRank reorders up to {trace.limit} passages per search. Arrows
            show the change from RRF to final rank. We keep up to{" "}
            {trace.sections_per_search} full sections.
          </p>
        </div>
        <div className="trace-card" ref={card}>
          {selected && <Scores hit={selected} answer={result} open={open} />}
        </div>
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
  const [match, setMatch] = useState<Evidence>();
  const modal = useRef<HTMLDialogElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  function dismiss() {
    modal.current?.close();
    close();
  }
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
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
            selection={{ doc: match.source.document, match }}
            expanded
            close={() => viewer.current?.close()}
            onExpand={() => viewer.current?.close()}
          />
        )}
      </dialog>
    </dialog>
  );
}
