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

interface Props {
  item: Scenario;
  result: Answer;
  focusId: string | undefined;
  onFocus: (evidence: Evidence) => void;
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

export function Finding({ item, result, focusId, onFocus }: Props) {
  const { status, evidence, difference } = result;
  const [before, after] = evidence;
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
      <button className="figure" onClick={() => onFocus(entry)}>
        <span className="figure-label">
          v{source.document.version} ·{" "}
          {source.document.effective_from.slice(0, 4)}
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
          {labels[status]}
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
          {before && !before.amount && before.source.kind === "table_row" ? (
            <dl className="key-values">
              {before.source.content.split(" | ").map((cell) => {
                const divider = cell.indexOf(": ");
                return (
                  <div key={cell}>
                    <dt>{cell.slice(0, divider)}</dt>
                    <dd>{cell.slice(divider + 2)}</dd>
                  </div>
                );
              })}
            </dl>
          ) : (
            <p className="verdict">{result.answer.replace(/ \[\d+\]/g, "")}</p>
          )}
          {status === "abstained" && (
            <div className="explanation">
              <Info size={16} />
              <p>
                {item.slug === "access"
                  ? "Try this same question as HR & Security to see how the available evidence changes."
                  : "A policy owner would need to confirm this. No answer was inferred from unrelated sections."}
              </p>
            </div>
          )}
        </>
      )}

      {evidence.length > 0 && (
        <div className="citations">
          <h2>Check the evidence</h2>
          {evidence.map((entry) => {
            const { document: doc, page, heading, passage_id } = entry.source;
            const active = focusId === passage_id;
            return (
              <button
                key={passage_id}
                className="citation"
                aria-pressed={active}
                onClick={() => onFocus(entry)}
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
