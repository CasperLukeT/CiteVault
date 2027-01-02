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
  showOverview,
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
  if (!keyword || !full) return null;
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
        Policy tests · {summary.total} questions
      </span>
      <span className="binder" aria-hidden="true">
        <i />
        <i />
      </span>
      <div>
        <p className="eyebrow">Finding the evidence · {date}</p>
        <h1 tabIndex={-1}>
          Did search find
          <br />
          <em>the whole rule?</em>
        </h1>
        <p>
          We asked {summary.answerable} questions that the sample policies could
          answer. With just the matching lines, CiteVault found all the facts it
          needed for{" "}
          <strong>
            {keyword.complete} of {summary.answerable}
          </strong>
          . Reading the full policy sections raised that to{" "}
          <strong>
            {full.complete} of {summary.answerable}
          </strong>
          .
        </p>
        <button className="study-cta" onClick={() => explore("jury-duty")}>
          See the missing sentence <ArrowRight size={17} />
        </button>
        <button className="answer-jump" onClick={answers}>
          Check the answers <ChevronRight size={16} />
        </button>
      </div>
      <div className="study-chart">
        <span className="tape" aria-hidden="true" />
        <h2>Questions with all the facts</h2>
        <p>
          Each square stands for one question. Both tests used the same keyword
          search.
        </p>
        {[
          { name: "One passage per section", result: keyword },
          { name: "Full sections", result: full },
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
        {improved > 0 && (
          <span className="margin-gain">+{improved} with the same search</span>
        )}
        <p className="study-footnote">
          This counts what CiteVault found before writing an answer. We tested
          the other {summary.total - summary.answerable} questions separately to
          check whether CiteVault declined to answer when it should.
        </p>
        <button className="follow-jump" onClick={follow}>
          See what happened on 44 new questions <ArrowRight size={15} />
        </button>
      </div>
    </section>
  );
}

function inspectCopy(entry: StudyCase) {
  switch (entry.id) {
    case "lost-laptop":
      return "The policy says “missing device.” A search by meaning finds the hotline even though the employee uses different words.";
    case "phone-ticket":
      return "The timer starts differently for phone and web requests. Sorting the matches again puts the wrong rule first. Try including the full section.";
    case "jury-duty":
      return "The table gives 10 working days. Is that per year or per event? Include full sections to see both searches pick up the missing rule.";
    case "home-claim-window":
      return "Both editions use almost the same sentence. The number of days changed. Jump to the answer to see why CiteVault quoted the rules directly.";
    case "overseas-hotel":
      return "The question asks about a hotel abroad. The table calls this international lodging. Check the domestic and international limits on the same page.";
    default:
      return entry.evidence.length === 0
        ? "This person has no policy that answers the question. A similar passage could be misleading. Did CiteVault decline to answer?"
        : "Do the matches include everything this person needs? Compare the two searches, then check the recorded answer.";
  }
}

const searchNotes: Record<string, string> = {
  fts: "Looks for words from the question.",
  fts_cover: "Favors matching words that appear close together.",
  dense: "Looks for similar meaning, even with different words.",
  rrf: "Combines the lists from keyword and meaning searches.",
  standard_rank: "Scores the best 20 combined matches again.",
  reserve_rank: "Keeps the top two from each search before scoring again.",
  union_rank: "Scores every distinct match from both lists again.",
};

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
      <p className="method-hint">{searchNotes[method]}</p>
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
        <p>No passage matched.</p>
      )}
      {result.complete !== null && (
        <small>
          Required passages found · {result.found.filter(Boolean).length}/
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
  const condition =
    item.id === "jury-duty"
      ? item.evidence.find((e) => e.source.content.includes("per event"))
      : undefined;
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
      <p>
        {condition && expand
          ? "The table gives 10 working days. The sentence next to it explains how often the allowance applies."
          : inspectCopy(item)}
      </p>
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
        <strong>Compare the searches</strong>
        <label>
          <input
            type="checkbox"
            checked={expand}
            onChange={() => setExpand(!expand)}
          />{" "}
          Include full sections
        </label>
      </div>
      {condition && (
        <div className="case-clue" role="status">
          <strong>{expand ? "Now included" : "The missing sentence"}</strong>“
          {condition.source.content}”
        </div>
      )}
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
  const [scores, setScores] = useState(false);
  const hits = (key: string) =>
    summary.methods[methodKey(key, expand)]?.complete;
  const contrast = summary.comparisons.find(
    (c) =>
      c.baseline === (expand ? "fts_parent" : "rrf") &&
      c.candidate === (expand ? "standard_parent" : "standard_rank"),
  )?.completeness;
  return (
    <div className="method-details">
      <div className="case-controls">
        <h3>Which search found the most?</h3>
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
        Out of {summary.answerable} questions, searching by meaning (vector)
        found every required passage for <strong>{hits("dense")}</strong>.
        Combining it with keyword search and sorting the matches again found{" "}
        <strong>{hits("standard_rank")}</strong>. Keywords alone found{" "}
        <strong>{hits("fts")}</strong>.
      </p>
      <div
        className={"study-table" + (scores ? "" : " simple-scores")}
        role="region"
        aria-label="Method scores"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>All facts found</th>
              {!scores && <th>How it works</th>}
              {scores && (
                <>
                  <th>Recall@5</th>
                  <th>MRR</th>
                  <th>nDCG@5</th>
                  <th>Mean chars</th>
                </>
              )}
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
                  {!scores && (
                    <td className="short-method">{searchNotes[name]}</td>
                  )}
                  {scores && (
                    <>
                      <td data-field="Recall@5">
                        {percent(score.recall_at_5)}
                      </td>
                      <td data-field="MRR">{decimal(score.mrr)}</td>
                      <td data-field="nDCG@5">{decimal(score.ndcg_at_5)}</td>
                      <td data-field="Mean chars">
                        {Math.round(score.mean_context_chars)}
                      </td>
                    </>
                  )}
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      </div>
      <button
        className="metrics-toggle"
        aria-pressed={scores}
        onClick={() => setScores(!scores)}
      >
        <ChartColumn size={15} />{" "}
        {scores
          ? "Show plain explanations"
          : "Show ranking scores and text length"}
      </button>
      <details>
        <summary>How we compared the searches</summary>
        <p>
          Every search used the same questions, roles and policy versions. Each
          could select four different sections, split evenly between versions
          for a comparison. “Include full sections” changes how much of each
          section CiteVault reads.
        </p>
        {contrast && (
          <div className="paired">
            <h4>
              {expand
                ? "Reranked hybrid vs. keyword, both with full sections"
                : "Reranked hybrid vs. hybrid, single passages"}
            </h4>
            <p>
              {contrast.wins} improved · {contrast.losses} worse ·{" "}
              {contrast.ties} unchanged. The change in complete evidence was{" "}
              {(contrast.difference * 100).toFixed(1)} percentage points. The
              95% bootstrap interval runs from {(contrast.low * 100).toFixed(1)}{" "}
              to {(contrast.high * 100).toFixed(1)} points across{" "}
              {contrast.groups} fact groups.
            </p>
          </div>
        )}
        <h4>How to read the ranking scores</h4>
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
  const { standard, union } = timings.measurements;
  return (
    <div className="method-details">
      <h3>Is a longer search worth the wait?</h3>
      {standard && union && (
        <p>
          Checking every match took <strong>{ms(union.p50_ms)}</strong> on a
          typical run. Checking just the top 20 took{" "}
          <strong>{ms(standard.p50_ms)}</strong>.
          {summary.methods.standard_rank?.complete ===
            summary.methods.union_rank?.complete && (
            <>
              {" "}
              Both found all the required facts for{" "}
              <strong>
                {summary.methods.standard_rank?.complete} of{" "}
                {summary.answerable}
              </strong>{" "}
              questions when reading one passage per section.
            </>
          )}
        </p>
      )}
      <div className="paired">
        <h4>What could a shorter list miss?</h4>
        <p>
          A passage matching both the words and the meaning can push another
          useful result off the list.{" "}
          {summary.losses_at_cut === 0 ? (
            "Here, every question that had all the facts before the cut still had them afterwards."
          ) : (
            <>
              The cut left {summary.losses_at_cut} of {summary.answerable}{" "}
              questions missing facts they had before.
            </>
          )}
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
              <th>Matches checked</th>
              <th>Avg. pairs</th>
              <th>All facts</th>
              <th>Median</th>
              <th>95th percentile</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["standard", "Top 20"],
              ["reserve", "Keep top two per search"],
              ["union", "All matches"],
            ].map(([key, label]) => {
              if (!key) return null;
              const row = timings.measurements[key],
                quality = summary.methods[key + "_rank"];
              return row && quality ? (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td data-field="Avg. pairs">{row.mean_pairs?.toFixed(1)}</td>
                  <td data-field="All facts">
                    {quality.complete}/{quality.answerable}
                  </td>
                  <td data-field="Median">{ms(row.p50_ms)}</td>
                  <td data-field="95th pct.">{ms(row.p95_ms)}</td>
                </tr>
              ) : null;
            })}
          </tbody>
        </table>
      </div>
      <p>
        We timed the step that picks and sorts passages. Each pair is a question
        and a passage. Half the runs finished within the median time, and 95%
        within the last column’s time.
      </p>
      <details>
        <summary>How we combined, cut and timed the lists</summary>
        <p>
          With 25 candidates per search and an RRF constant of 60, a passage
          ranked last on both lists scores 2/85. A passage ranked first on just
          one scores 1/61. Twenty shared results can fill every place before the
          reranker sees a unique match.
        </p>
        <p>
          The first keyword hit dropped out in {summary.keyword_first_removed}{" "}
          of {summary.total} cases. The first vector hit dropped out in{" "}
          {summary.dense_first_removed}. Timing covers candidate selection and
          local reranking for {timings.trials * summary.total} warm measurements
          per method on {timings.platform}. The cut applies per edition.
          Embedding and answer generation are excluded.
        </p>
        <p>
          <a href={repo + "/blob/main/apps/api/tests/test_fusion.py"}>
            Read the synthetic regression test <ArrowUpRight size={14} />
          </a>
        </p>
      </details>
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
    requestAnimationFrame(() => {
      panel.current
        ?.querySelector<HTMLButtonElement>(
          '.study-tabs button[aria-pressed="true"]',
        )
        ?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "start" });
    });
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
        const report = panel.current?.closest(".report");
        report?.scrollTo(0, 0);
        report?.querySelector("h1")?.focus({ preventScroll: true });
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
      {href === "#results" && (
        <StudyLead
          summary={summary}
          explore={explore}
          answers={() => showPanel("answers")}
          follow={() => showPanel("transfer")}
        />
      )}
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
                      cases: "Examples",
                      methods: "Methods",
                      budget: "Speed",
                      answers: "Answer quality",
                      transfer: "New questions",
                      scale: "Access",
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
              We couldn’t find that question. Here’s another example you can
              explore.
            </p>
          )}
          <div className="shortlist">
            <span>Try a question</span>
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
        We couldn’t verify the test results. Reload them to try again.
        <button className="text-link" onClick={() => void resource.refetch()}>
          Try again
        </button>
      </div>
    );
  if (!resource.data)
    return (
      <div className="loading" role="status">
        Opening the policy test report…
      </div>
    );
  return <Results study={resource.data} position={position} />;
}

export default function Report({
  position,
  fromReceipt,
  fromClaim,
}: ReportProps & { fromReceipt: boolean; fromClaim: boolean }) {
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
        <span className="mast-label">Policy test report</span>
        {position.href !== "#results" && (
          <button className="report-home" onClick={showOverview}>
            <BookOpen size={15} aria-hidden="true" /> Summary
          </button>
        )}
        <button className="back-workspace" onClick={closeReport}>
          <ArrowLeft size={16} />{" "}
          {fromClaim
            ? "Back to claims"
            : fromReceipt
              ? "Back to receipt"
              : "Back to workspace"}
        </button>
      </header>
      <QueryClientProvider client={client}>
        <StudyLoader position={position} />
      </QueryClientProvider>
    </dialog>
  );
}
