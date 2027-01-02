"use client";
import { useMemo, useState } from "react";
import { QueryClient, useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChartNoAxesColumn,
  ChevronRight,
  CirclePlay,
  Files,
  FolderOpen,
  PencilLine,
  ReceiptText,
  RotateCcw,
  ScanSearch,
  Search,
} from "lucide-react";
import { focusTrigger } from "@/lib/dialog";
import { basePath, replay } from "@/lib/policy";
import { backToDesk, visitClaims } from "@/lib/report-navigation";
import { archive } from "@/lib/claims/archive";
import { buildRules, cents } from "@/lib/claims/rules";
import { crossYear, standard } from "@/lib/claims/examples";
import {
  assess,
  day,
  money,
  period,
  type Request,
  type Decision,
} from "@/lib/claims/assess";
import { Brand } from "../brand";
import { PaperClip, Pencil } from "../expense-file";
import { Edit } from "./edit";
import { Evidence, distinct } from "./evidence";
import { ClaimReport, statusLabel } from "./report";
import { Library } from "./library";
import "./desk.css";
import "./sheets.css";

type FileState = {
  input: Request;
  tab: "year" | "course" | "custom";
  omitted: string;
  custom?: Request;
  report: { different: boolean; selection: number | null };
};

export const initialFile: FileState = {
  input: crossYear,
  omitted: "",
  tab: "year",
  report: { different: false, selection: null },
};
type Props = {
  file: FileState;
  setFile: (file: FileState) => void;
  view: "desk" | "report" | "library";
  resultsHref: string;
};

function explanation(c: Decision) {
  if ("reason" in c)
    return (
      <>
        <b>{c.status === "review" ? "Needs review." : "No."}</b> {c.reason}{" "}
        {c.status === "review"
          ? "Check the details before using this claim."
          : ""}
      </>
    );
  const prefix = c.late ? (
    <>
      <b>Filed late.</b> The deadline was {day(c.due)}. Ask Finance to
      review.{" "}
    </>
  ) : c.over ? (
    <>
      <b>
        {c.within ? "Only " + money(c.within) + " fits." : "No budget left."}
      </b>{" "}
    </>
  ) : (
    <>
      <b>The full amount fits.</b>{" "}
    </>
  );
  return (
    <>
      {prefix}
      {c.used > 0 ? (
        <>
          You used {money(c.used)} of the {money(c.total)} budget for{" "}
          {period(c)}.
        </>
      ) : (
        <>
          The {period(c)} budget is {money(c.total)}.
        </>
      )}{" "}
      {!c.late && <>Filed on time. </>}
      {c.signers.join(" and ")} must sign.
    </>
  );
}

function Record({
  input,
  decision: c,
}: {
  input: Request;
  decision: Decision | undefined;
}) {
  const valid = c && "within" in c;
  const stamp = c ? statusLabel[c.status] : "Checking";
  return (
    <div className="cv-record">
      <div className="cv-backing" aria-hidden="true" />
      <section aria-label="Expense record" className="cv-paper">
        <div className="cv-merchant">
          <span aria-hidden="true">✷</span> Northstar Labs
        </div>
        <div className="cv-code">Employee expense · USD</div>
        <div className="cv-order">
          <b>{input.item}</b>
          <b>{money(cents(input.price))}</b>
        </div>
        <dl>
          {(["purchase", "invoice", "filing"] as const).map((field) => (
            <div key={field}>
              <dt>
                {field === "purchase"
                  ? "Purchased"
                  : field === "invoice"
                    ? "Invoice"
                    : "Filed"}
              </dt>
              <dd>
                <span data-governs={valid && field === c.timing.basis}>
                  {day(input[field])}
                </span>
              </dd>
            </div>
          ))}
        </dl>
        {valid ? (
          <>
            <dl>
              <div>
                <dt>
                  {c.limit.period === "monthly" ? "Monthly" : "Annual"} limit
                  {input.signed ? " incl. extra" : ""}
                </dt>
                <dd>{money(c.total)}</dd>
              </div>
              <div>
                <dt>Already spent</dt>
                <dd>− {money(c.used)}</dd>
              </div>
              <div className="cv-balance">
                <dt>Available</dt>
                <dd>{money(c.balance)}</dd>
              </div>
            </dl>
            <div className="cv-sum">
              <span>
                {c.late ? "Due date" : c.over ? "Over limit" : "Left after"}
              </span>
              <b>
                {c.late
                  ? day(c.due, "short")
                  : money(c.over || c.balance - c.price)}
              </b>
            </div>
          </>
        ) : (
          <div className="cv-blank">
            {c ? "No amount confirmed" : "Finding the rules…"}
          </div>
        )}
        <div className="cv-seal" data-status={c?.status} key={stamp}>
          {stamp}
        </div>
      </section>
      <PaperClip />
      {valid && (
        <div className="cv-ink" aria-hidden="true">
          {c.timing.basis === "purchase" ? "bought" : "invoiced"}
          <br />
          in {c.spending.slice(0, 4)}
          <svg
            viewBox="0 0 94 54"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 4 Q22 64 84 26 m-24-2 26 1-14 21" />
          </svg>
        </div>
      )}
    </div>
  );
}

export function ClaimDesk({ file, setFile, view, resultsHref }: Props) {
  const { input, omitted, tab } = file;
  const [dialog, open] = useState<"edit" | "evidence" | null>(null);
  const [client] = useState(() => new QueryClient());
  const {
    data: library,
    isError,
    refetch,
  } = useQuery(
    {
      queryKey: ["claim-archive"],
      staleTime: Infinity,
      retry: 1,
      queryFn: async ({ signal }) => {
        const response = await fetch(basePath + "/claims/index.json", {
          signal,
        });
        if (!response.ok) throw new Error("Missing claim archive");
        const books = archive.parse(await response.json());
        const rules = buildRules(books);
        return { books, rules, pages: books.reduce((n, b) => n + b.pages, 0) };
      },
    },
    client,
  );
  const rules = useMemo(
    () =>
      library &&
      (omitted
        ? buildRules(library.books.filter((b) => b.file !== omitted))
        : library.rules),
    [omitted, library],
  );
  const decision = rules && assess(rules, input);
  const valid = decision && "within" in decision;
  const sources = decision ? distinct(decision.sources).length : 0;
  const price = money(cents(input.price));
  const missing = library?.books.find((b) => b.file === omitted);
  function close() {
    open(null);
  }
  function reset() {
    setFile({ ...initialFile, report: file.report });
  }
  function save(request: Request) {
    setFile({
      ...file,
      input: request,
      custom: request,
      tab: "custom",
      omitted: "",
    });
    close();
  }
  return (
    <div className="case-cover cv-desk" data-tab={tab}>
      <header className="head">
        <Brand />
        <nav aria-label="Explore CiteVault">
          <a
            className="cv-search-link"
            aria-label="Search PDFs"
            href="#claim/library"
            onClick={visitClaims}
          >
            <Search size={17} />
            <span>Search PDFs</span>
            <span aria-hidden="true" className="cv-file-count">
              {library ? library.books.length + " PDFs" : "PDFs"}
            </span>
          </a>
          <a className="open" href="#workspace">
            More questions <ArrowUpRight size={17} />
          </a>
          <a className="full-report" href="#claim/report" onClick={visitClaims}>
            <ChartNoAxesColumn size={17} /> Full report
          </a>
        </nav>
      </header>
      <main className="cv-file">
        <nav className="cv-folders" aria-label="Example claims">
          <button
            aria-pressed={tab === "year"}
            onClick={() =>
              setFile({ ...file, input: crossYear, tab: "year", omitted: "" })
            }
          >
            <CalendarDays /> Year-end
          </button>
          <button
            aria-pressed={tab === "course"}
            onClick={() =>
              setFile({ ...file, input: standard, tab: "course", omitted: "" })
            }
          >
            <BookOpen /> Course
          </button>
          <a href="#receipt">
            <ReceiptText /> Quick check
          </a>
          {file.custom && (
            <button
              aria-label="Your claim"
              className="cv-personal-tab"
              aria-pressed={tab === "custom"}
              onClick={() =>
                file.custom &&
                setFile({
                  ...file,
                  input: file.custom,
                  tab: "custom",
                  omitted: "",
                })
              }
            >
              <PencilLine /> <span>Your claim</span>
            </button>
          )}
        </nav>
        <div className="cv-stock">
          <div className="cv-text">
            <div className="cv-small">
              <FolderOpen size={17} /> Expense check <i />{" "}
              <span>{input.item}</span>
            </div>
            <h1 className="cv-title" data-long={price.length > 7}>
              Can I claim <br />
              all <span>{price}</span>?
            </h1>
            <div className="cv-answer" role="status">
              {isError ? (
                <>
                  <b>The policy files didn’t load.</b> Check your connection and{" "}
                  <button className="cv-inline" onClick={() => void refetch()}>
                    try again
                  </button>
                  .
                </>
              ) : decision ? (
                explanation(decision)
              ) : (
                "Looking up the budget, deadline and signatures in the policy library…"
              )}
            </div>
            <div className="cv-actions">
              {sources > 0 ? (
                <button
                  className="cv-btn"
                  aria-haspopup="dialog"
                  onClick={focusTrigger(() => open("evidence"))}
                >
                  <ScanSearch size={19} /> Show {sources}{" "}
                  {sources === 1 ? "source" : "sources"}{" "}
                  <ArrowRight size={17} />
                </button>
              ) : null}
              <button
                disabled={!library}
                className={sources ? "cv-border" : "cv-btn"}
                aria-haspopup="dialog"
                onClick={focusTrigger(() => open("edit"))}
              >
                <PencilLine size={16} /> Edit claim
              </button>
              {tab === "custom" && (
                <button
                  className="cv-reset"
                  aria-label="Reset to year-end example"
                  title="Reset to year-end example"
                  onClick={reset}
                >
                  <RotateCcw size={17} />
                </button>
              )}
            </div>
            {valid && (
              <button
                className="cv-exception"
                role="switch"
                aria-checked={input.signed}
                onClick={() =>
                  setFile({
                    ...file,
                    input: { ...input, signed: !input.signed },
                    ...(tab === "custom" && {
                      custom: { ...input, signed: !input.signed },
                    }),
                  })
                }
              >
                <span className="cv-toggle">
                  <span>{input.signed && <Check size={12} />}</span>
                </span>
                <span>
                  {input.signed
                    ? "Signed exception applied"
                    : "Try a signed exception"}{" "}
                  <small>
                    +{money(decision.exception.increase)} · +
                    {decision.exception.days} days
                  </small>
                </span>
              </button>
            )}
            {missing && (
              <button
                className="cv-restore"
                onClick={() => setFile({ ...file, omitted: "" })}
              >
                <RotateCcw size={16} /> Restore {missing.title}
              </button>
            )}
          </div>
          <Record input={input} decision={decision} />
          <Pencil />
        </div>
      </main>
      <footer className="cv-foot">
        <a href="#claim/library" onClick={visitClaims}>
          <Files size={17} />
          {library
            ? library.books.length + " PDFs · " + library.pages + " pages"
            : "Policy library"}{" "}
          <ChevronRight size={14} />
        </a>
        <span>Fictional policies · USD</span>
        <a href="#workspace" className="phone-open">
          More questions <ArrowUpRight size={15} />
        </a>
        {replay && (
          <a href={basePath + "/watch/"}>
            <CirclePlay size={16} /> 40s workspace tour
          </a>
        )}
      </footer>
      {dialog === "edit" && library && (
        <Edit input={input} rules={library.rules} save={save} close={close} />
      )}
      {dialog === "evidence" && decision && (
        <Evidence
          input={input}
          decision={decision}
          close={close}
          alternative={rules && assess(rules, input, "filing")}
          omit={(name) => {
            setFile({ ...file, omitted: name });
            close();
          }}
        />
      )}
      {view === "library" && library && (
        <Library
          rules={library.rules}
          books={library.books}
          close={backToDesk}
        />
      )}
      {view === "report" && library && (
        <ClaimReport
          rules={library.rules}
          resultsHref={resultsHref}
          visit={file.report}
          saveVisit={(report) => setFile({ ...file, report })}
          close={backToDesk}
          load={(request) => {
            save(request);
            backToDesk();
          }}
        />
      )}
    </div>
  );
}
