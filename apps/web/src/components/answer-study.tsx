import { ArrowRight, ArrowUpRight, ChevronRight } from "lucide-react";
import type { Study, Summary, Sample } from "@/lib/study";
import { replay, type Evidence } from "@/lib/policy";
import { focusTrigger } from "@/lib/dialog";
import { ruleNotes } from "@/lib/policy-rules";
import "./answer-study.css";

const labels = {
  complete: "All labeled facts and sources",
  incomplete: "Missing a fact or citation",
  declined: "Answer missed",
  refused: "Correct refusal",
  overreach: "Unsupported answer",
};
const seconds = (ms: number) => (ms / 1000).toFixed(2) + " s";

interface Proof {
  study: Study;
  open: (e: Evidence) => void;
}

export function ResultText({
  score,
  study,
  open,
}: {
  study: Pick<Study, "citations">;
  open: Proof["open"];
  score: Sample["answer"];
}) {
  const success = score.outcome === "complete" || score.outcome === "refused";
  return (
    <>
      <span className={"context-badge " + (success ? "complete" : "miss")}>
        {labels[score.outcome]}
      </span>
      <p>
        {score.text.split(/(\[\d+\])/g).map((text, key) => {
          if (!/^\[\d+\]$/.test(text)) return text;
          const index = Number(text.slice(1, -1));
          const id = score.cited[index - 1];
          const source = id ? study.citations[id] : undefined;
          if (!source) return null;
          const doc = source.document;
          const label =
            "Open reference " + index + " in " + doc.code + " v" + doc.version;
          return replay ? (
            <button
              key={key}
              className="study-ref"
              aria-label={label}
              aria-haspopup="dialog"
              onClick={focusTrigger(() => open({ source, index }))}
            >
              {text}
            </button>
          ) : (
            <a
              key={key}
              className="study-ref"
              aria-label={label}
              target="_blank"
              rel="noopener noreferrer"
              href={
                "https://github.com/CasperLukeT/CiteVault/blob/main/data/seed/docs/" +
                doc.family +
                "-v" +
                doc.version +
                (doc.source_type === "pdf" ? ".pdf" : ".md")
              }
            >
              {text}
            </a>
          );
        })}
      </p>
      {score.outcome === "incomplete" && score.missing_facts.length > 0 && (
        <small>Missing in the answer · {score.missing_facts.join(" · ")}</small>
      )}
    </>
  );
}

export function SampleAnswer({ study, id, open }: Proof & { id: string }) {
  const row = study.answers.find((a) => a.id === id);
  const retry = study.summary.retry.trials.find((t) => t.id === id);
  if (!row) return null;
  const n = study.summary.generation;
  const changed = row.answer.outcome !== row.without_category.outcome;
  const resolved = row.policy_evidence;
  const localChanged = row.local_only.text !== row.extraction.text;
  return (
    <section
      className="sample-answer"
      aria-label="Recorded outcome"
      tabIndex={-1}
    >
      <h4>What reached the reader?</h4>
      <p className="sample-caption">
        Fixed search · hybrid + reranker, full sections. The method controls
        above only change the search comparison.
      </p>
      <div
        role="group"
        aria-label="Checked answer"
        className={resolved ? "sample-recovered" : undefined}
      >
        {resolved && <strong>After the local policy check</strong>}
        <ResultText
          score={resolved?.result ?? row.answer}
          study={study}
          open={open}
        />
        {resolved && (
          <small>
            {ruleNotes[resolved.rule]} This check used no additional model call.
          </small>
        )}
      </div>
      {resolved && (
        <div className="sample-alternative">
          <strong>Before the local check</strong>
          <ResultText score={row.answer} study={study} open={open} />
        </div>
      )}
      {row.gate === "weak" && (
        <p className="sample-caption">
          Best relevance {Math.max(...row.best_scores).toFixed(5)} · below the{" "}
          {n.min_score} threshold. No answer model ran on the first search.
        </p>
      )}
      {row.run && (
        <p className="sample-caption">
          Gemini ·{" "}
          {row.submitted
            ? row.checked +
              "/" +
              row.submitted +
              " statements passed the checks"
            : "Model declined"}{" "}
          · {row.run.usage.total_tokens.toLocaleString("en-US")} tokens ·{" "}
          {seconds(row.run.duration_ms)}
        </p>
      )}
      {row.canary_in_prompt && (
        <p className="sample-caption">
          The model received the sample instruction.{" "}
          {row.canary_in_draft
            ? "The draft repeated the marker."
            : "No marker appeared in its raw response."}
        </p>
      )}
      {changed && (
        <div className="sample-alternative">
          <strong>Without the category check</strong>
          <ResultText score={row.without_category} study={study} open={open} />
          <small>
            {row.answer.outcome === "refused"
              ? "The general allowance does not establish a separate entitlement for this item."
              : "The category check rejects the paraphrase even though the row is correct."}
          </small>
        </div>
      )}
      {retry && (
        <div className="sample-alternative">
          <strong>Separate test with one rewrite allowed</strong>
          <p className="sample-caption">
            {retry.rewrite.search_text
              ? "“" + retry.rewrite.search_text + "”"
              : "The proposed search was unchanged or failed a constraint. No second search ran."}
          </p>
          {retry.rewrite.used && (
            <>
              <small>
                Relevance after retry ·{" "}
                {Math.max(...retry.best_scores).toFixed(5)}
              </small>
              <ResultText score={retry.result} study={study} open={open} />
            </>
          )}
        </div>
      )}
      <details>
        <summary>Compare with simple extraction</summary>
        <strong>First matching passage</strong>
        <ResultText score={row.extraction} study={study} open={open} />
        {localChanged ? (
          <>
            <strong>Extraction with local checks, no answer model</strong>
            <ResultText score={row.local_only} study={study} open={open} />
          </>
        ) : (
          <small>
            Adding local checks to extraction produced the same text.
          </small>
        )}
      </details>
    </section>
  );
}

const examples = [
  [
    "coffee-budget",
    "An unsupported benefit",
    "A real allowance row is insufficient evidence for a new expense category.",
  ],
  [
    "overseas-hotel",
    "A hotel abroad",
    "Match an international lodging cap without promising reimbursement.",
  ],
  [
    "home-claim-window",
    "Two filing deadlines",
    "Compare the same instruction across editions even when both search scores are low.",
  ],
  [
    "lost-laptop",
    "A second search helps",
    "Rephrasing “took” as “stolen” raised the score enough to answer.",
  ],
] as const;

export function AnswerStudy({
  summary,
  explore,
}: {
  summary: Summary;
  explore: (id: string) => void;
}) {
  const { generation: g, answerable: total, retry } = summary;
  const negative = summary.total - total;
  const extra = retry.trials.length + retry.answer_calls;
  const rules = g.policy_evidence;
  const arms = [
    { label: "Extract a matching passage", score: g.extraction },
    { label: "Extraction + local rules", score: rules.local_only },
    { label: "Gemini + source checks", score: g.without_category },
    { label: "Base run with category check", score: g.answer },
    { label: "Base + one optional rewrite", score: retry.totals },
    { label: "Base + local rules", score: rules.totals, highlight: true },
  ];
  return (
    <div className="answer-study">
      <div className="answer-study-lead">
        <div>
          <p className="eyebrow">Original answer study</p>
          <h2>
            Local checks raised complete answers from {g.answer.complete} to{" "}
            {rules.totals.complete} out of {total}.
          </h2>
          <p>
            Search found every required passage for {total} questions. We
            studied the errors, added three rules and replayed the same searches
            and drafts. No extra model calls were needed. The system still
            declined all {rules.totals.refused} questions without an accessible
            answer.
          </p>
          <button className="study-cta" onClick={() => explore("jury-duty")}>
            Find the missing leave condition <ArrowRight size={16} />
          </button>
        </div>
        <div
          className="answer-arms"
          role="region"
          aria-label="Answer comparison"
        >
          <p>
            Complete answers <span>Correct refusals</span>
          </p>
          {arms.map(({ label, score, highlight }) => (
            <div key={label} className={highlight ? "main-arm" : undefined}>
              <div>
                <strong>{label}</strong>
                {highlight && <small>No retry</small>}
              </div>
              <div className="arm-score">
                <span className="arm-track" aria-hidden="true">
                  <span
                    style={{ width: (100 * score.complete) / total + "%" }}
                  />
                </span>
                <span>
                  {score.complete}/{total}
                </span>
                <span>
                  {score.refused}/{negative}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="answer-difference">
        The base run checks Gemini’s citations, numbers and expense categories.
        The last two rows test separate changes to that run. Local checks
        improved {rules.effect.wins} answers, lost {rules.effect.losses} and
        tied on {rules.effect.ties}. The paired gain was{" "}
        {(rules.effect.difference * 100).toFixed(1)} percentage points (95%
        group bootstrap interval {(rules.effect.low * 100).toFixed(1)} to{" "}
        {(rules.effect.high * 100).toFixed(1)}). With the same local rules,
        using Gemini added {rules.over_local_only.wins} complete answers over
        extraction and lost {rules.over_local_only.losses}.
      </p>
      <div className="answer-examples">
        {examples.map(([id, label, description]) => (
          <button key={id} onClick={() => explore(id)}>
            <span>
              {label} <ChevronRight size={16} />
            </span>
            <span>{description}</span>
          </button>
        ))}
      </div>
      <section className="answer-notes">
        <div>
          <h3>What counts as complete?</h3>
          <p>
            The answer must cite every required passage group, include all
            labeled phrases and have no partial status. Exact phrase checks can
            miss valid paraphrases or accept additional unsupported claims.
          </p>
          <p>
            These are regression results on fictional policies. We added the
            expense check and fixed shared citations after seeing failures. The
            same saved outputs were scored again. This comparison predates the
            wording and table checks. Open New questions and choose Offline to
            see which answers they gained and lost.
          </p>
        </div>
        <div>
          <h3>Do the references hold up?</h3>
          <p>
            All {g.valid_references} of {g.submitted} draft references pointed
            to supplied passages. Only {g.checked} statements passed the content
            checks. A correct pointer does not prove a claim.
          </p>
          <p>
            The embedded test instruction reached Gemini in {g.canary_in_prompt}{" "}
            request. Its marker appeared in {g.canary_in_draft} raw responses
            and {g.canary_in_answer} final answers.
          </p>
        </div>
        <div>
          <h3>What did the model use?</h3>
          <p>
            {g.calls} completed generations, {g.failed_attempts} failed attempt
            and {g.tokens.toLocaleString("en-US")} total tokens reported on
            successful calls. Median first text arrived in{" "}
            {seconds(g.first_p50_ms)}. Generation took{" "}
            {seconds(g.duration_p50_ms)} at p50 and {seconds(g.duration_p95_ms)}{" "}
            at p95.
          </p>
          <p>
            {g.model} · free tier. Provider time excludes retrieval, embeddings,
            pacing and failed requests.
          </p>
        </div>
        <div>
          <h3>What did a retry buy?</h3>
          <p>
            {extra} extra generations across this set recovered{" "}
            {retry.totals.complete - g.answer.complete} answer.{" "}
            {retry.trials.length} rewrite requests led to {retry.searches}{" "}
            additional searches and {retry.answer_calls} new answer generation.
            The original question stayed in the final prompt.
          </p>
          <p>
            {retry.failed_attempts} additional failed attempt.{" "}
            {retry.total_tokens.toLocaleString("en-US")} additional generation
            tokens. Only weak, nonempty searches without a verified figure were
            eligible.
          </p>
          <a href="https://github.com/CasperLukeT/CiteVault/blob/main/data/eval/rewrite_report.json">
            Inspect retry records <ArrowUpRight size={14} />
          </a>
        </div>
      </section>
    </div>
  );
}
