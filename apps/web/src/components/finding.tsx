import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  CircleDashed,
  FileText,
  Info,
  ShieldCheck,
} from "lucide-react";
import {
  effectiveDate,
  type Answer,
  type Evidence,
  type Scenario,
} from "@/lib/policy";
import type { ReactNode } from "react";
import { focusTrigger } from "@/lib/dialog";
import { TableRow } from "./table-row";
import type { Selection } from "./inspector";
import type { EvidenceRule } from "@/lib/generated/types.gen";
import { filingPair, type relatedExtract } from "@/lib/policy-rules";

interface Props {
  item: Scenario;
  correction: string | undefined;
  action?: ReactNode;
  result: Answer;
  rule: EvidenceRule | null | undefined;
  focusId: string | undefined;
  related: ReturnType<typeof relatedExtract>;
  onFocus: (evidence: NonNullable<Selection["match"]>) => void;
}

function money(value: string, currency: string) {
  return Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value));
}

const labels = {
  verified: "Amounts verified",
  partial: "Partial evidence",
  linked: "Source linked",
  abstained: "Insufficient evidence",
};

export function Finding({
  item,
  result,
  rule,
  related,
  focusId,
  onFocus,
  action,
  correction,
}: Props) {
  const { status, evidence, difference } = result;
  const [before, after] = evidence;
  const filing = rule === "matched_deadlines" ? filingPair(result) : undefined;
  const delta = Number(difference?.change);
  const longFigures =
    evidence.some(
      (e) => e.amount && money(e.amount.value, e.amount.currency).length > 5,
    ) || (difference?.percent?.length ?? 0) > 7;
  const DeltaIcon =
    delta < 0 ? ArrowDownRight : delta > 0 ? ArrowUpRight : ArrowRight;

  function value(entry: Evidence) {
    const { index, source, amount } = entry;
    if (!amount) return null;
    return (
      <button className="figure" onClick={focusTrigger(() => onFocus(entry))}>
        <span className="figure-label">
          v{source.document.version} ·{" "}
          {item.request.scope?.mode === "version" &&
          item.request.scope.effective_on
            ? "From " + effectiveDate(source.document)
            : source.document.effective_from.slice(0, 4)}
        </span>
        <span className="dollars">
          {money(amount.value, amount.currency)}
          <sup>[{index}]</sup>
        </span>
        <span className="sr-only">
          Show citation {index} for version {source.document.version}
        </span>
      </button>
    );
  }
  return (
    <section className="finding" aria-label="Policy answer" aria-live="polite">
      <div className="answer-head">
        <span className={"status " + status}>
          {status === "verified" ? (
            <ShieldCheck size={16} />
          ) : status === "linked" ? (
            <FileText size={15} />
          ) : (
            <CircleDashed size={15} />
          )}
          {correction ??
            (rule === "table_interval" ? "Range matched" : labels[status])}
        </span>
        {evidence.length > 0 && (
          <span className="count">
            {evidence.length} {evidence.length === 1 ? "source" : "sources"}
          </span>
        )}
      </div>

      {difference && before?.amount && after?.amount ? (
        <>
          <div className={longFigures ? "figures long-figures" : "figures"}>
            {value(before)}
            <ArrowRight className="direction" strokeWidth={1.2} />
            {value(after)}
            {difference.percent !== null && (
              <span className="change">
                <DeltaIcon size={16} />
                {difference.percent.replace(/^-/, "").replace(/\.0$/, "")}%
              </span>
            )}
          </div>
          <p className="verdict">
            The{" "}
            {after.amount.period === "Per month"
              ? "monthly "
              : after.amount.period === "Per night"
                ? "nightly "
                : after.amount.period === "Per day"
                  ? "daily "
                  : ""}
            limit{" "}
            {delta === 0
              ? "stayed the same"
              : (delta < 0 ? "fell" : "rose") + " by "}
            {delta !== 0 && (
              <strong>
                {money(String(Math.abs(delta)), after.amount.currency)}
              </strong>
            )}{" "}
            under v{after.source.document.version}, effective{" "}
            {effectiveDate(after.source.document)}.
          </p>
        </>
      ) : (
        <>
          {before?.amount && (
            <div
              className={
                "figures single" + (longFigures ? " long-figures" : "")
              }
            >
              {value(before)}
              <span className="unit">{before.amount.period.toLowerCase()}</span>
            </div>
          )}
          {filing ? (
            <div className="deadline-pair">
              {[filing.previous, filing.current].map((line) => {
                const amount = line.daysOrHours + " " + line.unit;
                const [start, end] = line.text.split(amount);
                return (
                  <div key={line.index}>
                    <span>v{line.source.document.version}</span>
                    <p>
                      {start}
                      <strong>{amount}</strong>
                      {end}{" "}
                      <button
                        onClick={focusTrigger(() =>
                          onFocus({ source: line.source }),
                        )}
                        aria-label={
                          "Show filing rule in v" + line.source.document.version
                        }
                      >
                        [{line.index}]
                      </button>
                    </p>
                  </div>
                );
              })}
            </div>
          ) : before &&
            !before.amount &&
            before.source.kind === "table_row" &&
            (evidence.length === 1 ||
              rule === "allowance_period" ||
              rule === "table_interval") ? (
            <>
              {rule === "table_interval" && (
                <p className="verdict">
                  {result.answer.split(before.source.content)[0]?.trim()}
                </p>
              )}
              <TableRow
                className="key-values"
                content={before.source.content}
                reference={
                  rule === "table_interval" && (
                    <button
                      aria-label="Show matching row [1]"
                      onClick={focusTrigger(() => onFocus(before))}
                    >
                      [1]
                    </button>
                  )
                }
              />
              {rule === "table_interval" &&
                evidence.slice(1).map((entry) => (
                  <p className="verdict allowance-condition" key={entry.index}>
                    {entry.source.content}{" "}
                    <button
                      aria-label={"Show condition " + entry.index}
                      onClick={focusTrigger(() => onFocus(entry))}
                    >
                      [{entry.index}]
                    </button>
                  </p>
                ))}
              {rule === "allowance_period" && after && (
                <p className="verdict allowance-condition">
                  {result.answer
                    .slice(before.source.content.length)
                    .replace(/ \[\d+\]/g, "")
                    .trim()}{" "}
                  <button
                    aria-label="Show the allowance period"
                    onClick={focusTrigger(() => onFocus(after))}
                  >
                    [2]
                  </button>
                </p>
              )}
            </>
          ) : before?.excerpt ? (
            <div className="literal-match">
              <p>Matching sentence</p>
              <blockquote>{before.excerpt}</blockquote>
              <details key={before.source.passage_id}>
                <summary>Check the full paragraph for conditions</summary>
                <p className="verdict">{before.source.content}</p>
              </details>
            </div>
          ) : (
            <p className="verdict">{result.answer.replace(/ \[\d+\]/g, "")}</p>
          )}
          {related && (
            <div className="explanation related-extract">
              <Info size={16} />
              <div>
                <p>
                  {related.split
                    ? "Check how the passage connects "
                    : "No wording match for "}
                  <strong>
                    {related.terms.map((t) => "“" + t + "”").join(", ")}
                  </strong>
                  {related.split
                    ? " to the other details."
                    : ". Review the passage or try different wording."}
                </p>
                <button
                  type="button"
                  className="text-link"
                  aria-pressed={focusId === related.source.passage_id}
                  onClick={focusTrigger(() =>
                    onFocus({
                      source: related.source,
                      purpose: "Related passage",
                    }),
                  )}
                >
                  <span>Related passage · {related.source.heading}</span>
                  <ArrowUpRight size={15} />
                </button>
              </div>
            </div>
          )}
          {status === "abstained" &&
            !related &&
            !correction &&
            item.slug !== "access" && (
              <div className="explanation">
                <Info size={16} />
                <p>
                  A policy owner would need to confirm this. No answer was
                  inferred from unrelated sections.
                </p>
              </div>
            )}
        </>
      )}

      {evidence.length > 0 && (
        <div className="citations">
          <div className="evidence-heading">
            <h2>Check the evidence</h2>
            {action}
          </div>
          {evidence.map((entry) => {
            const { document: doc, page, heading, passage_id } = entry.source;
            const active = focusId === passage_id;
            return (
              <button
                key={passage_id}
                className="citation"
                aria-pressed={active}
                onClick={focusTrigger(() => onFocus(entry))}
              >
                <span className="cite-ref">[{entry.index}]</span>
                <span className="cite-info">
                  <strong>
                    {doc.title} <span>v{doc.version}</span>
                  </strong>
                  <span>
                    {doc.source_type === "pdf"
                      ? "p. " + page
                      : "§ " + entry.source.section_path.split("~")[0]}{" "}
                    · {heading}
                    {rule === "allowance_period"
                      ? entry.index === 1
                        ? " · Allowance"
                        : " · Period"
                      : ""}
                  </span>
                </span>
                <span className="cite-status">
                  {doc.status === "active" ? "Current" : "Previous"}
                </span>
                <ChevronRight size={17} strokeWidth={1.6} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function RemoveEvidence({
  item,
  onToggle,
}: {
  item: Scenario;
  onToggle: () => void;
}) {
  const { scope, omit_earlier_evidence: missing } = item.request;
  if (scope?.mode !== "compare") return null;
  return (
    <div className="stress-test">
      <label>
        <input type="checkbox" checked={missing} onChange={onToggle} />
        <span className="checkbox">
          {missing && <Check size={13} strokeWidth={3} />}
        </span>
        <span>Remove v{scope.earlier} evidence</span>
      </label>
      <p>
        {missing
          ? "The earlier edition is excluded. No change can be calculated."
          : "Test what happens when one source is missing."}
      </p>
    </div>
  );
}
