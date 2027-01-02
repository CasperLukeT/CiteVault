import { ArrowRight, FileText, FolderMinus } from "lucide-react";
import { useState } from "react";
import { focusTrigger } from "@/lib/dialog";
import { type Source, edition } from "@/lib/claims/archive";
import {
  day,
  money,
  period,
  type Request,
  type Decision,
  type Calculation,
} from "@/lib/claims/assess";
import { Sheet } from "./sheet";
import { SourceSheet } from "./source";

function trace(c: Calculation, input: Request) {
  const window = c.deadline.anchor;
  const approval = c.approval;
  const rule = c.exception;
  return [
    {
      source: c.limit.source,
      title: "How much fits?",
      answer:
        money(c.limit.amount) +
        " base limit" +
        (input.signed
          ? " + " + money(c.exception.increase) + " exception"
          : "") +
        " for " +
        period(c) +
        ". " +
        (c.used > c.total
          ? "Earlier spending of " +
            money(c.used) +
            " already exceeds the limit."
          : money(c.total) +
            " − " +
            money(c.used) +
            " used = " +
            money(c.balance) +
            " available."),
    },
    {
      source: c.timing.source,
      title: "Which dates matter?",
      answer:
        "Use the " +
        c.timing.basis +
        " on " +
        day(c.spending) +
        " for the budget. Filing on " +
        day(input.filing) +
        " sets the approval and paperwork rules.",
    },
    {
      source: c.deadline.source,
      title: "Was it on time?",
      answer:
        (c.late ? "Late. Ask Finance to review." : "Yes.") +
        " The deadline was " +
        day(c.due) +
        ". Count " +
        c.deadline.days +
        " days" +
        (input.signed ? " plus " + rule.days + " extra" : "") +
        " from the day after the " +
        window +
        " on " +
        day(input[window]) +
        ".",
    },
    {
      source: approval.source,
      title: "Who needs to sign?",
      answer:
        c.signers.join(" + ") +
        ". The receipt price of " +
        money(c.price) +
        (c.price > approval.threshold ? " exceeds " : " is within ") +
        approval.first +
        "’s " +
        money(approval.threshold) +
        " authority.",
    },
    {
      source: c.proof.source,
      title: "What do I attach?",
      answer: "Include " + c.proof.papers + ".",
    },
    {
      source: rule.source,
      title: input.signed
        ? "What changed the limit?"
        : "Can I get an exception?",
      answer:
        "A signed " +
        rule.name +
        " adds " +
        money(rule.increase) +
        " and " +
        rule.days +
        " days." +
        (input.signed ? " Both are included." : " No exception applied."),
    },
    {
      source: c.product.source,
      title: "Is the item covered?",
      answer: c.product.item + " qualifies for the " + c.group + " budget.",
    },
    {
      source: c.ownership.source,
      title: "Who paid for it?",
      answer: "The claim assumes you paid. Company-issued items are excluded.",
    },
  ];
}

type Props = {
  decision: Decision;
  alternative: Decision | undefined;
  input: Request;
  close: () => void;
  omit: (file: string) => void;
};
export function distinct(sources: Source[]) {
  return Array.from(
    new Map(sources.map(({ book }) => [book.file, book])).values(),
  );
}
export function Evidence({
  decision: c,
  alternative,
  input,
  close,
  omit,
}: Props) {
  const rows =
    "within" in c
      ? trace(c, input)
      : c.sources.map((source) => ({
          source,
          title: source.article.name,
          answer: source.paragraph.text,
        }));
  const books = distinct(c.sources);
  const [picked, setPicked] = useState(books[0]?.file ?? "");
  const [source, open] = useState<Source | null>(null);
  return (
    <Sheet title="Check the sources" kind="evidence" close={close}>
      <div className="cv-guide">
        <h3>
          {"within" in c
            ? c.late
              ? "The claim was filed late"
              : money(c.within) + " of " + money(c.price) + " fits the limit"
            : c.status === "review"
              ? "A rule is missing or unclear"
              : "This item is excluded"}
        </h3>
        <p>
          {"reason" in c
            ? c.reason
            : "Finance makes the final payment decision. "}{" "}
          Select any answer to open the highlighted passage in the original PDF.
        </p>
      </div>
      {"within" in c &&
        alternative &&
        "within" in alternative &&
        c.limit.source.book.file !== alternative.limit.source.book.file &&
        c.limit.amount !== alternative.limit.amount && (
          <aside className="cv-alternative">
            <strong>
              Why use {money(c.limit.amount)} instead of{" "}
              {money(alternative.limit.amount)}?
            </strong>
            <p>
              The {c.timing.basis} on {day(c.spending)} sets the base limit. The{" "}
              <button
                className="cv-inline"
                aria-haspopup="dialog"
                onClick={focusTrigger(() => open(alternative.limit.source))}
              >
                {money(alternative.limit.amount)} edition
              </button>{" "}
              took effect on {day(alternative.limit.source.book.from)}.
            </p>
          </aside>
        )}
      <div className="cv-evidence-list">
        {rows.map(({ source, title, answer }) => (
          <button
            key={source.book.file + source.article.section}
            aria-haspopup="dialog"
            onClick={focusTrigger(() => open(source))}
          >
            <span>
              <strong>{title}</strong>
              <span>{answer}</span>
            </span>
            <span className="cv-cite">
              <FileText size={17} />
              {source.book.code} · p. {source.article.page}
              <ArrowRight size={16} />
            </span>
          </button>
        ))}
      </div>
      {"within" in c && (
        <details className="cv-remove">
          <summary>
            <FolderMinus size={17} /> What if a policy is missing?
          </summary>
          <p>
            Set a file aside to see whether there is still enough evidence to
            answer. You can put it back immediately.
          </p>
          <div>
            <select
              aria-label="Policy to set aside"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
            >
              {books.map((book) => (
                <option key={book.file} value={book.file}>
                  {book.title} · {edition(book)}
                </option>
              ))}
            </select>
            <button className="cv-btn" onClick={() => omit(picked)}>
              Set aside
            </button>
          </div>
        </details>
      )}
      {source && <SourceSheet source={source} close={() => open(null)} />}
    </Sheet>
  );
}
