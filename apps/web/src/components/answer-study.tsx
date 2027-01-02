import { useState } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight } from "lucide-react";
import type { Study, Summary, Sample } from "@/lib/study";
import { replay, type Evidence } from "@/lib/policy";
import { focusTrigger } from "@/lib/dialog";
import { ruleNotes } from "@/lib/policy-rules";
import "./answer-study.css";

const labels = {
  complete: "All required facts and sources",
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
      <h4>What answer did CiteVault give?</h4>
      <p className="sample-caption">
        This saved answer used full sections from the combined, re-ranked
        search. The controls above let you compare searches without changing the
        answer.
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
              ? "A general spending limit doesn’t tell us whether this item qualifies."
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
    "Does a home office budget cover coffee?",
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
  const [all, setAll] = useState(false);
  const extra = retry.trials.length + retry.answer_calls;
  const rules = g.policy_evidence;
  const arms = [
    { label: "First matching passage", score: g.extraction },
    { label: "First passage with policy rules", score: rules.local_only },
    { label: "Gemini with citation checks", score: g.without_category },
    { label: "Original answer checks", baseline: true, score: g.answer },
    { label: "Original checks and one retry if needed", score: retry.totals },
    {
      label: "With three extra policy rules",
      score: rules.totals,
      highlight: true,
    },
  ];
  return (
    <div className="answer-study">
      <div className="answer-study-lead">
        <div>
          <p className="eyebrow">
            Writing the answer · {summary.total} questions
          </p>
          <h2>Did the answers include every fact?</h2>
          <p>
            This test used both keywords and meaning to find sources for all{" "}
            {total} questions the policies could answer. Only{" "}
            <strong>{g.answer.complete} answers</strong> included every required
            fact and source. We reviewed the mistakes and applied three extra
            rules to the same drafts.{" "}
            <strong>
              {rules.totals.complete} of {total}
            </strong>{" "}
            passed. CiteVault also declined all {rules.totals.refused} questions
            it couldn’t support.
          </p>
          <button className="study-cta" onClick={() => explore("jury-duty")}>
            See the jury duty example <ArrowRight size={16} />
          </button>
        </div>
        <div
          className="answer-arms"
          role="region"
          aria-label="Answer comparison"
        >
          <p>
            All facts cited <span>Correct refusals</span>
          </p>
          {arms
            .filter((row) => all || row.baseline || row.highlight)
            .map(({ label, score, highlight }) => (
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
          <button
            className="compare-answers"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all
              ? "Show just before and after"
              : `Compare all ${arms.length} approaches`}{" "}
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
      <details className="answer-difference">
        <summary>How we compared the answers</summary>
        <p>
          We combined keyword and vector search, reranked the matches and sent
          full sections to Gemini. The original checks cover citations, numbers
          and expense categories. We tested the retry and the extra rules
          separately. Local checks improved {rules.effect.wins} answers, lost{" "}
          {rules.effect.losses} and tied on {rules.effect.ties}. The paired gain
          was {(rules.effect.difference * 100).toFixed(1)} percentage points
          (95% group bootstrap interval {(rules.effect.low * 100).toFixed(1)} to{" "}
          {(rules.effect.high * 100).toFixed(1)}). With the same local rules,
          using Gemini added {rules.over_local_only.wins} complete answers over
          extraction and lost {rules.over_local_only.losses}.
        </p>
      </details>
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
