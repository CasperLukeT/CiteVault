"use client";

import { ArrowUpRight, Check, ListChecks, X } from "lucide-react";
import { useModal } from "@/lib/dialog";
import type { Inspection } from "@/lib/stream";
import type { Evidence } from "@/lib/policy";
import { ruleNotes } from "@/lib/policy-rules";
import "./answer-checks.css";

const decisions = {
  calculation: "Calculated from both editions",
  extraction: "Read directly from the source",
  model: "Built from cited statements",
  refusal: "No supported answer",
};

const gates = {
  partial:
    "Only one version has a matching source. That tells us its limit, but we need both versions to calculate a change.",
  weak: "The search was too uncertain to ask Gemini. A low score can still hide a useful source.",
  ready: "The search found a close match.",
  blocked:
    "The question included an instruction that could interfere with checking policy evidence.",
  conflict:
    "Check the selected editions and any dates in the question. No answer was generated.",
  too_long: "The matching text was too long to check in one request.",
};

const support = {
  table: "Exact table row",
  verbatim: "Exact wording",
  linked: "Linked paraphrase",
};

const seconds = (ms: number) => (ms / 1000).toFixed(2) + " s";

function reason(
  review: NonNullable<Inspection["review"]>,
  trace: Inspection["trace"],
) {
  const gap = review.extract_gap;
  if (gap?.split_across_sentences)
    return "The words appeared in different sentences. We couldn’t verify the connection between them.";
  if (gap)
    return (
      "Some terms did not match the selected passage. Check " +
      gap.terms.map((term) => "“" + term + "”").join(", ") +
      "."
    );
  if (
    review.gate === "too_long" &&
    !trace.ranking.some((r) => r.passages.length)
  )
    return "The question left too little room to score the policy text. Search stopped before any documents or models were queried.";
  return gates[review.gate];
}

interface Props {
  inspection: Inspection;
  close: () => void;
  show: (e: Evidence) => void;
}

export default function AnswerChecks({ inspection, close, show }: Props) {
  const dialog = useModal();
  const { review, trace, result } = inspection;
  if (!review) return null;
  const { response, verification, answer_origin: origin } = review;
  const [before, after] = result.evidence;
  const afterValue = after?.amount,
    beforeValue = before?.amount;
  const rewrite = trace.rewrite;
  const money =
    result.evidence.every((e) => e.amount) && result.evidence.length > 0;
  return (
    <dialog
      ref={dialog}
      className="checks-dialog"
      aria-label="Check the answer"
      onCancel={close}
    >
      <header>
        <ListChecks size={18} />
        <span>Check the answer</span>
        <button
          className="icon"
          aria-label="Close answer checks"
          onClick={close}
        >
          <X size={20} />
        </button>
      </header>
      <div className="checks-body">
        <h2>{decisions[origin]}</h2>
        <p>
          {reason(review, trace)}{" "}
          {money
            ? "CiteVault checks the category, currency, amount and period in the original table." +
              (result.difference ? " It calculates the difference itself." : "")
            : origin === "model"
              ? "You can open the original wording below. A paraphrase can leave out a condition even when the link is right."
              : ""}
        </p>
        {review.evidence_rule && (
          <div className="checks-rule">
            <h3>Local policy check</h3>
            <p>{ruleNotes[review.evidence_rule]}</p>
          </div>
        )}
        {result.difference && beforeValue && afterValue && (
          <div className="checks-math">
            <span>
              {afterValue.category} · {afterValue.period.toLowerCase()}
            </span>
            <strong>
              {afterValue.currency} {afterValue.value} − {beforeValue.value} ={" "}
              {result.difference.change}
            </strong>
            {result.difference.percent !== null && (
              <span>
                {result.difference.change} ÷ {beforeValue.value} × 100 ={" "}
                {Number(result.difference.percent)}%
              </span>
            )}
          </div>
        )}
        {rewrite && (
          <p>
            {rewrite.used
              ? "Search retried with “" + rewrite.search_text + "”"
              : "The suggested rewrite was discarded."}{" "}
            The original question and scope stayed in place. The rewrite used{" "}
            {rewrite.run.usage.total_tokens} tokens.
          </p>
        )}
        <div className="checks-rule">
          <h3>
            {!response
              ? "No AI draft"
              : response.mode === "recorded"
                ? "Gemini · recorded response"
                : "Gemini · live response"}
          </h3>
          {response && verification ? (
            <>
              <p>
                {verification.submitted
                  ? verification.valid_references +
                    " of " +
                    verification.submitted +
                    " references link to passages that Gemini received."
                  : "The model declined to answer."}
              </p>
              <details className="raw-signals">
                <summary>Model, timing and token use</summary>
                <p>
                  {response.model} · {review.submitted_sources.length} passages
                  supplied.
                </p>
                <dl className="checks-stats">
                  <div>
                    <dt>First token</dt>
                    <dd>{seconds(response.first_ms)}</dd>
                  </div>
                  <div>
                    <dt>Generation</dt>
                    <dd>{seconds(response.duration_ms)}</dd>
                  </div>
                  <div>
                    <dt>Total tokens</dt>
                    <dd>
                      {response.usage.total_tokens.toLocaleString("en-US")}
                    </dd>
                  </div>
                </dl>
                <small>
                  Provider request on {response.started_utc.slice(0, 10)} UTC.
                  Excludes search, deliberate waiting and replay time.
                </small>
              </details>
              {verification.claims.map((claim, i) => {
                const evidence =
                  verification.answer.evidence[claim.citation - 1];
                if (!evidence) return null;
                const doc = evidence.source.document;
                return (
                  <div key={i} className="checked-claim">
                    <div>
                      <span>
                        <Check size={14} />
                        {support[claim.support]}
                      </span>
                      <span>Input {claim.source_slot}</span>
                    </div>
                    <p>{claim.statement}</p>
                    {claim.quote !== claim.statement && (
                      <blockquote>{claim.quote}</blockquote>
                    )}
                    <button
                      className="text-link"
                      onClick={() => {
                        dialog.current?.close();
                        show(evidence);
                      }}
                    >
                      Open {doc.code} · v{doc.version} ·{" "}
                      {doc.source_type === "pdf"
                        ? "p. " + evidence.source.page
                        : "§ " +
                          evidence.source.section_path.split("~")[0]}{" "}
                      <ArrowUpRight size={14} />
                    </button>
                  </div>
                );
              })}
              {verification.rejected.map(({ item, reason }, i) => (
                <p key={i} className="check-warning">
                  {item
                    ? "Claim " + item + " excluded"
                    : "Comparison incomplete"}{" "}
                  · {reason.replaceAll("_", " ")}
                </p>
              ))}
            </>
          ) : (
            <p>
              {review.gate === "ready" || review.gate === "partial"
                ? "There was no saved model response for these passages. CiteVault could only quote the source."
                : "CiteVault did not send these passages to an AI model."}
            </p>
          )}
        </div>
        {review.signals.length > 0 && (
          <p className="check-warning">
            Flagged content ·{" "}
            {review.signals.map((s) => s.replaceAll("_", " ")).join(", ")}
          </p>
        )}
      </div>
    </dialog>
  );
}
