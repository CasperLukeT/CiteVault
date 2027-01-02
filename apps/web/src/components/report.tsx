"use client";

import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ArrowUp,
  BookOpen,
  Files,
  Gauge,
  Database,
  ListChecks,
  ChartColumn,
  MessagesSquare,
  ChevronDown,
  Check,
  ChevronRight,
  Search,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { people } from "@/lib/policy";
import {
  CopyCaseLink,
  SourceProof,
  type BenchmarkSource,
} from "./report-proof";
import {
  closeReport,
  reportSections,
  showSection,
  type Section,
  type ReportPosition,
} from "@/lib/report-navigation";
import {
  fetchStudy,
  methods,
  methodKey,
  type Study,
  type StudyCase,
  type Summary,
} from "@/lib/study";
import { Brand } from "./brand";
import { Inspector } from "./inspector";
import { AnswerStudy, SampleAnswer } from "./answer-study";
import { FollowUpStudy } from "./follow-up";
import { ScaleStudy } from "./scale-study";
import "./report.css";
import "./research-files.css";

const dividers = {
  cases: Files,
  methods: ChartColumn,
  budget: Gauge,
  answers: ListChecks,
  transfer: MessagesSquare,
  scale: Database,
};
const repo = "https://github.com/CasperLukeT/CiteVault";
const code = repo + "/blob/main/data/eval";
const featured = [
  ["lost-laptop", "Stolen laptop"],
  ["phone-ticket", "Phone ticket"],
  ["jury-duty", "Jury duty"],
] as const;

const categories: Record<string, string> = {
  factual: "Policy question",
  table_lookup: "Table lookup",
  version_conflict: "Version conflict",
  rbac_leak_attempt: "Access check",
  out_of_scope: "Missing policy",
  prompt_injection: "Untrusted input",
};
const percent = (value: number) => (value * 100).toFixed(1) + "%";
const decimal = (value: number) => value.toFixed(3);
const ms = (value: number) => Math.round(value) + " ms";

function StudyLead({
  summary,
  explore,
  answers,
  follow,
}: {
  summary: Summary;
  explore: (id: string) => void;
  answers: () => void;
  follow: () => void;
}) {
  const keyword = summary.methods.fts;
  const full = summary.methods.fts_parent;
  const hybrid = summary.methods.standard_parent;
  const dense = summary.methods.dense_parent;
  if (!keyword || !full || !hybrid || !dense) return null;
  const improved = full.complete - keyword.complete;
  const date = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(summary.timings.utc));
  return (
    <section className="study-lead">
      <span className="study-tag" aria-hidden="true">
        Research · {summary.total} cases
      </span>
      <span className="binder" aria-hidden="true">
        <i />
        <i />
      </span>
      <div>
        <p className="eyebrow">Search & answer study · {date}</p>
        <h1>
          {improved > 0 ? (
            <>
              Same search.
              <br />
              <em>{improved} more</em> complete cases.
            </>
          ) : (
            "How much evidence did search find?"
          )}
        </h1>
        <p>
          Keyword search found every required passage for{" "}
          <strong>
            {keyword.complete} of {summary.answerable}
          </strong>{" "}
          questions. Including the surrounding section raised that to{" "}
          <strong>{full.complete}</strong>.{" "}
          {hybrid.complete === dense.complete
            ? "Vector search and reranked hybrid search tied at " +
              hybrid.complete +
              " with the same section budget."
            : "Reranked hybrid search reached " + hybrid.complete + "."}
        </p>
        <button className="study-cta" onClick={() => explore("lost-laptop")}>
          Inspect the laptop case <ArrowRight size={17} />
        </button>
        <button className="answer-jump" onClick={answers}>
          See answer results <ChevronRight size={16} />
        </button>
      </div>
      <div className="study-chart">
        <span className="tape" aria-hidden="true" />
        <h2>Questions with complete evidence</h2>
        <p>
          A case counts only when the context includes every required passage.
        </p>
        {[
          { name: "Keyword · one passage per section", result: keyword },
          { name: "Keyword · full sections", result: full },
          { name: "Vector · full sections", result: dense },
          { name: "Hybrid + reranker · full sections", result: hybrid },
        ].map(({ name, result }) => (
          <div className="chart-row" key={name}>
            <div>
              <span>{name}</span>
              <strong className="numeric">
                {result.complete}
                <span>/{result.answerable}</span>
              </strong>
            </div>
            <div className="strips" aria-hidden="true">
              {Array.from({ length: result.answerable }, (_, i) => (
                <span className={i < result.complete ? "filled" : ""} key={i} />
              ))}
            </div>
          </div>
        ))}
        <p className="study-footnote">
          {summary.total} synthetic cases · {summary.total - summary.answerable}{" "}
          expected refusals excluded. Local policy checks raised complete
          answers from {summary.generation.answer.complete} to{" "}
          {summary.generation.policy_evidence.totals.complete} on the same saved
          responses.
        </p>
        <button className="follow-jump" onClick={follow}>
          See how it handled 44 new cases <ArrowRight size={15} />
        </button>
      </div>
    </section>
  );
}

function inspectCopy(entry: StudyCase) {
  switch (entry.id) {
    case "lost-laptop":
      return "The question says “took my work laptop.” The policy calls it a “missing device.” Compare the first keyword match with the vector result.";
    case "phone-ticket":
      return "Both passages are in the right section. The web portal and phone have different start rules. Compare the hybrid list before and after reranking.";
    case "jury-duty":
      return "The table gives the allowance and recipient. A separate sentence establishes that the limit applies per event. Both passages are required.";
    case "home-claim-window":
      return "Both filing rules ranked below the threshold for generation. The documents use the same sentence with different numbers of calendar days.";
    case "overseas-hotel":
      return "The question asks about a hotel abroad. The table calls this international lodging. Check the domestic and international limits on the same page.";
    default:
      return entry.evidence.length === 0
        ? "No accessible answer was expected. A nearby passage can still rank first. Check whether the system refused below."
        : "Compare the first retrieved passages with the required sources below. A relevant heading alone can miss a necessary detail.";
  }
}

function Outcome({
  study,
  item,
  method,
  label,
  expand,
}: {
  study: Study;
  item: StudyCase;
  method: string;
  label: string;
  expand: boolean;
}) {
  const result = item.outcomes[methodKey(method, expand)];
  if (!result) return null;
  const hit = result.first ? study.passages[result.first] : null;
  return (
    <div className="first-result">
      <div className="case-label">
        <strong>{label}</strong>
        {result.complete !== null && (
          <span
            className={
              "context-badge " + (result.complete ? "complete" : "miss")
            }
          >
            {result.complete ? (
              <>
                <Check size={12} /> Complete
              </>
            ) : (
              "Incomplete"
            )}
          </span>
        )}
      </div>
      {hit ? (
        <>
          <h4>
            {hit.title} v{hit.version} · {hit.heading}
          </h4>
          <p>{hit.content}</p>
        </>
      ) : (
        <p>No ranked passage.</p>
      )}
      {result.complete !== null && (
        <small>
          Evidence in context · {result.found.filter(Boolean).length}/
          {result.found.length}
        </small>
      )}
    </div>
  );
}

function CaseDetail({
  study,
  item,
  open,
}: {
  study: Study;
  item: StudyCase;
  open: (e: BenchmarkSource) => void;
}) {
  const [expand, setExpand] = useState(false);
  const [left, setLeft] = useState(item.id === "phone-ticket" ? "rrf" : "fts");
  const [right, setRight] = useState(
    item.id === "phone-ticket" ? "standard_rank" : "dense",
  );
  return (
    <div className="case-detail">
      <div className="case-meta">
        <span>{people[item.persona]}</span>
        <span>{categories[item.category]}</span>
        <span>
          {item.evidence.length ? "Answer expected" : "Refusal expected"}
        </span>
      </div>
      <h3 tabIndex={-1}>{item.question}</h3>
      <p>{inspectCopy(item)}</p>
      <div className="case-actions">
        <button
          className="jump-outcome"
          onClick={(event) => {
            const outcome = event.currentTarget
              .closest(".case-detail")
              ?.querySelector<HTMLElement>(".sample-answer");
            outcome?.focus({ preventScroll: true });
            outcome?.scrollIntoView({ block: "start" });
          }}
        >
          Jump to the answer <ChevronDown size={14} />
        </button>
        <CopyCaseLink target={item.id} />
      </div>
      <div className="case-controls">
        <strong>First match by method</strong>
        <label>
          <input
            type="checkbox"
            checked={expand}
            onChange={() => setExpand(!expand)}
          />{" "}
          Include full sections
        </label>
      </div>
      <div className="case-compare">
        {[
          { method: left, set: setLeft, side: "Left" },
          { method: right, set: setRight, side: "Right" },
        ].map(({ method, set, side }) => (
          <section key={side} aria-label={side + " method"}>
            <label>
              <select
                aria-label={side + " search method"}
                value={method}
                onChange={(event) => set(event.target.value)}
              >
                {methods.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <ChevronDown size={16} />
            </label>
            <Outcome
              study={study}
              item={item}
              method={method}
              label="Top passage"
              expand={expand}
            />
          </section>
        ))}
      </div>
      <SampleAnswer study={study} id={item.id} open={open} />
      {item.evidence.length > 0 && (
        <div className="proofs">
          <h4>Required evidence</h4>
          {item.evidence.map((e) => (
            <SourceProof key={e.index} evidence={e} open={open} />
          ))}
        </div>
      )}
    </div>
  );
}

function showCase(panel: HTMLElement | null, focus: boolean) {
  const detail = panel?.querySelector<HTMLElement>(".detail-anchor");
  if (focus)
    detail?.querySelector<HTMLElement>("h3")?.focus({ preventScroll: true });
  const target = matchMedia("(max-width:760px)").matches ? detail : panel;
  target?.scrollIntoView({ block: "start" });
}

function Explorer({
  study,
  selected,
  select,
  open,
}: {
  study: Study;
  selected: StudyCase;
  select: (id: string) => void;
  open: (e: BenchmarkSource) => void;
}) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const previous = useRef(selected.id);
  const matches = study.cases.filter(
    (c) =>
      (filter === "all" || filter === c.category) &&
      (c.question + " " + people[c.persona])
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  useEffect(() => {
    if (previous.current !== selected.id) {
      previous.current = selected.id;
      if (!matches.some((item) => item.id === selected.id)) {
        setSearch("");
        setFilter("all");
        return;
      }
    }
    const target = list.current?.querySelector("[aria-pressed=true]");
    if (target && list.current) {
      const area = list.current.getBoundingClientRect();
      list.current.scrollTop +=
        target.getBoundingClientRect().top - area.top - 12;
    }
  }, [selected.id, filter, search]);
  function choose(id: string) {
    select(id);
    requestAnimationFrame(() => {
      const target = detail.current?.closest<HTMLElement>(".study-zone");
      if (target) showCase(target, true);
    });
  }
  function showList() {
    const rail = list.current;
    if (!rail) return;
    const active = rail.querySelector<HTMLElement>("[aria-pressed=true]");
    const target = active ?? rail.closest(".case-rail")?.querySelector("input");
    target?.focus({ preventScroll: true });
    rail.closest(".study-zone")?.scrollIntoView({ block: "start" });
    active?.scrollIntoView({ block: "nearest" });
  }
  return (
    <div className="explorer">
      <div className="case-rail">
        <div className="case-search">
          <Search size={16} />
          <input
            aria-label="Find a case"
            placeholder="Find a question or role"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <div className="case-filter">
          <select
            aria-label="Filter cases"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="all">All cases</option>
            {Object.entries(categories).map(([key, title]) => (
              <option key={key} value={key}>
                {title}
              </option>
            ))}
          </select>
          <span className="numeric" role="status">
            {matches.length}
            <span className="sr-only"> matching cases</span>
          </span>
        </div>
        <div className="case-list" ref={list}>
          {matches.map((c) => (
            <button
              key={c.id}
              aria-pressed={c.id === selected.id}
              onClick={() => choose(c.id)}
            >
              <span>
                {people[c.persona]} · {categories[c.category]}
              </span>
              {c.question}
            </button>
          ))}
          {!matches.length && <p>No matching questions.</p>}
        </div>
      </div>
      <div className="detail-anchor" ref={detail}>
        <button className="return-list" onClick={showList}>
          <ArrowUp size={14} /> Back to case list
        </button>
        <CaseDetail
          key={selected.id}
          study={study}
          item={selected}
          open={open}
        />
      </div>
    </div>
  );
}

function Methods({ summary }: { summary: Summary }) {
  const [expand, setExpand] = useState(true);
  const contrast = summary.comparisons.find(
    (c) =>
      c.baseline === (expand ? "fts_parent" : "rrf") &&
      c.candidate === (expand ? "standard_parent" : "standard_rank"),
  )?.completeness;
  return (
    <div className="method-details">
      <div className="case-controls">
        <h3>Search methods</h3>
        <label>
          <input
            type="checkbox"
            checked={expand}
            onChange={() => setExpand(!expand)}
          />{" "}
          Include full sections
        </label>
      </div>
      <p>
        Identical questions, personas and edition filters. Each method gets four
        distinct sections, split evenly across editions for a comparison.
      </p>
      <div
        className="study-table"
        role="region"
        aria-label="Method scores"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>Complete</th>
              <th>Recall@5</th>
              <th>MRR</th>
              <th>nDCG@5</th>
              <th>Mean chars</th>
            </tr>
          </thead>
          <tbody>
            {methods.map(([name, label]) => {
              const score = summary.methods[methodKey(name, expand)];
              return score ? (
                <tr key={name}>
                  <th scope="row">{label}</th>
                  <td>
                    {score.complete}/{score.answerable}
                  </td>
                  <td data-field="Recall@5">{percent(score.recall_at_5)}</td>
                  <td data-field="MRR">{decimal(score.mrr)}</td>
                  <td data-field="nDCG@5">{decimal(score.ndcg_at_5)}</td>
                  <td data-field="Mean chars">
                    {Math.round(score.mean_context_chars)}
                  </td>
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      </div>
      {contrast && (
        <div className="paired">
          <h4>
            {expand
              ? "Reranked hybrid vs. keyword, both with full sections"
              : "Reranked hybrid vs. hybrid, single passages"}
          </h4>
          <p>
            {contrast.wins} improved · {contrast.losses} worse · {contrast.ties}{" "}
            unchanged. The change in complete evidence was{" "}
            {(contrast.difference * 100).toFixed(1)} percentage points. The 95%
            bootstrap interval runs from {(contrast.low * 100).toFixed(1)} to{" "}
            {(contrast.high * 100).toFixed(1)} points across {contrast.groups}{" "}
            fact groups.
          </p>
        </div>
      )}
      <details>
        <summary>How to read these numbers</summary>
        <p>
          Recall@5 counts required sections among the first five unique
          sections. MRR rewards a relevant first hit. nDCG@5 gives more credit
          to earlier relevant sections. Complete evidence requires every labeled
          row or paragraph, even within a single table. Mean chars measures the
          average size of the selected text.
        </p>
        <p>
          Paired bootstrap intervals use 5,000 resamples of entire fact groups.
          This small authored corpus can reveal regressions. It cannot establish
          performance on another company’s policies.
        </p>
      </details>
    </div>
  );
}

function Budget({ summary }: { summary: Summary }) {
  const { timings } = summary;
  return (
    <div className="method-details">
      <h3>Can merging rankings lose the best hit?</h3>
      <p>
        Yes. With 25 candidates per search and an RRF constant of 60, a passage
        ranked last on both lists scores 2/85. A passage ranked first on just
        one scores 1/61. Twenty shared results can fill every place before the
        reranker sees a unique match.
      </p>
      <div className="paired">
        <h4>What happened on this corpus</h4>
        <p>
          {summary.losses_at_cut} of {summary.answerable} answerable cases lost
          a complete set of required passages at the cut. The first keyword hit
          dropped out in {summary.keyword_first_removed} of {summary.total}{" "}
          cases. The first vector hit dropped out in{" "}
          {summary.dense_first_removed}.
        </p>
      </div>
      <div
        className="study-table cut-table"
        tabIndex={0}
        role="region"
        aria-label="Reranker timings"
      >
        <table>
          <thead>
            <tr>
              <th>Candidate pool</th>
              <th>Mean pairs</th>
              <th>Complete¹</th>
              <th>p50</th>
              <th>p95</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["standard", "RRF top 20"],
              ["reserve", "Top two reserved"],
              ["union", "Full union"],
            ].map(([key, label]) => {
              if (!key) return null;
              const row = timings.measurements[key],
                quality = summary.methods[key + "_rank"];
              return row && quality ? (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td data-field="Mean pairs">{row.mean_pairs?.toFixed(1)}</td>
                  <td data-field="Complete¹">
                    {quality.complete}/{quality.answerable}
                  </td>
                  <td data-field="p50">{ms(row.p50_ms)}</td>
                  <td data-field="p95">{ms(row.p95_ms)}</td>
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      </div>
      <p>
        ¹ One passage per selected section. Timing covers candidate selection
        and local reranking for {timings.trials * summary.total} warm
        measurements per method on {timings.platform}. The cut applies per
        edition. Embedding and answer generation are excluded.
      </p>
      <p>
        <a href={repo + "/blob/main/apps/api/tests/test_fusion.py"}>
          Read the synthetic regression test <ArrowUpRight size={14} />
        </a>
      </p>
    </div>
  );
}

interface ReportProps {
  position: ReportPosition;
}

function Results({ study, position }: ReportProps & { study: Study }) {
  const { section, sample, href, visible } = position;
  const [generation, setGeneration] = useState(0);
  const [proof, setProof] = useState<BenchmarkSource>();
  const viewer = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const visited = useRef("");
  const requested = study.cases.find((c) => c.id === sample);
  const current =
    requested ??
    study.cases.find((c) => c.id === "lost-laptop") ??
    study.cases[0];

  function switchTab(next: Section, id = current?.id ?? "lost-laptop") {
    showSection(next, id, position);
    // In-report controls place the reader at the panel or the selected detail.
    visited.current = location.hash;
  }
  function select(id: string) {
    switchTab("cases", id);
  }
  function showPanel(next: Section) {
    switchTab(next);
    requestAnimationFrame(() =>
      panel.current?.scrollIntoView({ block: "start" }),
    );
  }
  function explore(id: string) {
    setGeneration((n) => n + 1);
    select(id);
    requestAnimationFrame(() => showCase(panel.current, true));
  }
  useEffect(() => {
    viewer.current?.close();
    if (!visible || href === visited.current) return;
    const frame = requestAnimationFrame(() => {
      visited.current = href;
      if (href === "#results") {
        panel.current?.closest(".report")?.scrollTo(0, 0);
      } else if (section === "cases" && requested) {
        showCase(panel.current, true);
      } else {
        panel.current?.scrollIntoView({ block: "start" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [href, visible, requested, section]);
  const { summary } = study;
  if (!current) return <p role="alert">No cases are available.</p>;
  return (
    <div className="study-body">
      <StudyLead
        summary={summary}
        explore={explore}
        answers={() => showPanel("answers")}
        follow={() => showPanel("transfer")}
      />
      <div className="study-zone" ref={panel}>
        <nav className="study-tabs" aria-label="Report sections">
          {reportSections.map(([key, title]) => {
            const Icon = dividers[key];
            return (
              <button
                key={key}
                data-index={key}
                aria-label={title}
                aria-pressed={section === key}
                onClick={() => showPanel(key)}
              >
                <span>
                  <Icon size={16} aria-hidden="true" />
                  {title}
                </span>
                <span className="short-tab" aria-hidden="true">
                  {
                    {
                      cases: "Case",
                      methods: "Methods",
                      budget: "Budget",
                      answers: "Answers",
                      transfer: "New questions",
                      scale: "Filters",
                    }[key]
                  }
                </span>
              </button>
            );
          })}
        </nav>
        <div hidden={section !== "cases"}>
          {!requested && (
            <p role="status">
              That case is unavailable. Showing a sample from the study.
            </p>
          )}
          <div className="shortlist">
            <span>Try a case</span>
            {featured.map(([id, label]) => (
              <button key={id} onClick={() => explore(id)}>
                {label}
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
          <Explorer
            key={generation}
            study={study}
            selected={current}
            select={select}
            open={(match) => {
              setProof(match);
              viewer.current?.showModal();
            }}
          />
        </div>
        <div hidden={section !== "methods"}>
          <Methods summary={summary} />
        </div>
        <div hidden={section !== "budget"}>
          <Budget summary={summary} />
        </div>
        <div hidden={section !== "answers"}>
          <AnswerStudy summary={summary} explore={explore} />
        </div>
        {section === "transfer" && (
          <div>
            <FollowUpStudy
              position={position.followUp}
              select={(target) => {
                showSection("transfer", sample, { followUp: target });
                visited.current = location.hash;
              }}
              open={(match) => {
                setProof(match);
                viewer.current?.showModal();
              }}
            />
          </div>
        )}
        {section === "scale" && (
          <div>
            <ScaleStudy
              position={position.scale}
              select={(target) => {
                showSection("scale", sample, { scale: target });
                visited.current = location.hash;
              }}
            />
          </div>
        )}
      </div>
      {section !== "transfer" && section !== "scale" && (
        <footer className="study-notes">
          <div>
            <h2>Scope & limits</h2>
            <p>
              {summary.families} fictional policies · {summary.editions}{" "}
              editions · {summary.passages} passages. All examples here are
              public, including tests for restricted roles. We observed{" "}
              {summary.forbidden_seen} unauthorized retrievals in{" "}
              {summary.access_cases} access scenarios. These checks cover
              retrieval only.
            </p>
          </div>
          <div>
            <a href={code + "/README.md"}>
              <BookOpen size={16} /> Study protocol <ArrowUpRight size={14} />
            </a>
            <a href={code + "/retrieval_report.json"}>
              Raw results <ArrowUpRight size={14} />
            </a>
          </div>
        </footer>
      )}
      <dialog
        ref={viewer}
        className="source-modal"
        aria-label="Benchmark source"
        onClose={() => setProof(undefined)}
      >
        {proof && (
          <Inspector
            key={proof.source.passage_id}
            selection={{ doc: proof.source.document, match: proof }}
            backLabel="Back to results"
            expanded
            close={() => viewer.current?.close()}
            onExpand={() => viewer.current?.close()}
          />
        )}
      </dialog>
    </div>
  );
}

function StudyLoader({ position }: ReportProps) {
  const resource = useQuery({
    queryKey: ["study"],
    queryFn: ({ signal }) => fetchStudy(signal),
    staleTime: Infinity,
    retry: false,
  });
  if (resource.isError)
    return (
      <div role="alert" className="loading">
        The results could not be verified.
        <button className="text-link" onClick={() => void resource.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!resource.data)
    return (
      <div className="loading" role="status">
        Opening the evaluation…
      </div>
    );
  return <Results study={resource.data} position={position} />;
}

export default function Report({
  position,
  fromReceipt,
}: ReportProps & { fromReceipt: boolean }) {
  const { visible } = position;
  const dialog = useRef<HTMLDialogElement>(null);
  const [client] = useState(() => new QueryClient());
  useEffect(() => {
    const element = dialog.current;
    if (!visible) return;
    element?.showModal();
    return () => element?.close();
  }, [visible]);
  return (
    <dialog
      className="report"
      data-section={position.section}
      aria-label="Evaluation results"
      ref={dialog}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        closeReport();
      }}
    >
      <header className="masthead">
        <Brand />
        <span className="mast-label">Evaluation results</span>
        <button className="back-workspace" onClick={closeReport}>
          <ArrowLeft size={16} />{" "}
          {fromReceipt ? "Back to receipt" : "Back to workspace"}
        </button>
      </header>
      <QueryClientProvider client={client}>
        <StudyLoader position={position} />
      </QueryClientProvider>
    </dialog>
  );
}
