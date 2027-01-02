import { useMemo, useEffect, useRef } from "react";
import {
  ArrowRight,
  ChartNoAxesColumn,
  ChevronDown,
  Check,
  Minus,
} from "lucide-react";
import { visitReport } from "@/lib/report-navigation";
import type { Rules } from "@/lib/claims/rules";
import { compare } from "@/lib/claims/checks";
import { day, money, type Decision, type Request } from "@/lib/claims/assess";
import { cents } from "@/lib/claims/rules";
import { Sheet } from "./sheet";

export const statusLabel = {
  full: "Within limit",
  partial: "Over limit",
  spent: "Budget spent",
  late: "Filed late",
  excluded: "Excluded",
  review: "Review needed",
};

type Result = ReturnType<typeof compare>[number];

function summary(c: Decision | Result["expected"]) {
  const label = statusLabel[c.status];
  if (!("within" in c)) return label;
  const signed = Array.isArray(c.signers) ? c.signers.join(" + ") : c.signers;
  return (
    label +
    " · " +
    money(c.within) +
    " fits · due " +
    day(c.due) +
    " · " +
    signed
  );
}

type Visit = { selection: number | null; different: boolean };

function Case({
  expanded,
  toggle,
  row,
  load,
  index,
}: {
  expanded: boolean;
  toggle: () => void;
  row: Result;
  load: (request: Request) => void;
  index: number;
}) {
  const { request, baseline, pass, expected, filing, policy } = row;
  return (
    <details className="cv-case" open={expanded}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          toggle();
        }}
      >
        <span className="cv-small">{String(index + 1).padStart(2, "0")}</span>
        <b>{request.item}</b>
        <span className="cv-result" data-same={pass === baseline}>
          {pass && baseline ? <Check size={16} /> : <Minus size={16} />}
          {pass === baseline
            ? pass
              ? "Both match"
              : "Both miss"
            : pass
              ? "Date rule wins"
              : "Filing wins"}
        </span>
        <ChevronDown size={16} />
      </summary>
      <div>
        <p>
          {money(cents(request.price))} purchase on {day(request.purchase)},
          invoiced {day(request.invoice)} and filed {day(request.filing)}.
          Earlier use {money(cents(request.used))}.
          {request.signed ? " Signed exception." : ""}
          {request.issued ? " Company-issued." : ""}
        </p>
        <dl>
          <dt>Filing date only</dt>
          <dd>{summary(filing)}</dd>
          <dt>Policy dates</dt>
          <dd>{summary(policy)}</dd>
          <dt>Expected</dt>
          <dd>{summary(expected)}</dd>
        </dl>
        <button className="cv-btn" onClick={() => load(request)}>
          Open this claim <ArrowRight size={16} />
        </button>
      </div>
    </details>
  );
}

export function ClaimReport({
  visit,
  saveVisit,
  rules,
  resultsHref,
  close,
  load,
}: {
  visit: Visit;
  saveVisit: (visit: Visit) => void;
  rules: Rules;
  resultsHref: string;
  close: () => void;
  load: (r: Request) => void;
}) {
  const rows = useMemo(() => compare(rules), [rules]);
  const policy = rows.filter((r) => r.pass).length;
  const baseline = rows.filter((r) => r.baseline).length;
  const filter = visit.different;
  const list = useRef<HTMLDivElement>(null);
  const initial = useRef(visit.selection);
  function reveal() {
    requestAnimationFrame(() => {
      const entry = list.current?.querySelector<HTMLDivElement>(
        ".cv-case[open] summary",
      );
      entry?.focus({ preventScroll: true });
      entry?.scrollIntoView({ block: "start" });
    });
  }
  useEffect(() => {
    if (initial.current !== null) reveal();
  }, []);
  return (
    <Sheet title="Claim checks" kind="checks" close={close}>
      <div className="cv-comparison">
        <div>
          <div className="cv-small">
            Full report · {rows.length} simulated claims
          </div>
          <h3>Which date gets it right?</h3>
          <p>
            Filing in January can put a December purchase under the wrong limit.
            We checked each claim twice against the same PDFs.
          </p>
        </div>
        <div className="cv-bars">
          {(
            [
              ["Use the filing date for every rule", baseline],
              ["Follow each policy’s dates", policy],
            ] as const
          ).map(([label, count]) => (
            <div key={label}>
              <div>
                {label}{" "}
                <b>
                  {count}/{rows.length}
                </b>
              </div>
              <div aria-hidden="true">
                {rows.map((r, i) => (
                  <i
                    key={i}
                    data-hit={label.startsWith("Use") ? r.baseline : r.pass}
                  />
                ))}
              </div>
            </div>
          ))}
          <small>Each colored mark is a matching result.</small>
        </div>
      </div>
      <div className="cv-report-links">
        <button
          className="cv-btn"
          onClick={() => {
            const selection = rows.findIndex(
              (row) => row.pass && !row.baseline,
            );
            if (selection >= 0) {
              saveVisit({ ...visit, selection });
              reveal();
            }
          }}
        >
          See where the results differ <ArrowRight size={16} />
        </button>
        <a className="cv-inline" href={resultsHref} onClick={visitReport}>
          <ChartNoAxesColumn size={17} /> Earlier search & answer study{" "}
          <ArrowRight size={16} />
        </a>
      </div>
      <details className="cv-method">
        <summary>What counts as a match?</summary>
        <p>
          We wrote the expected outcomes by hand and use these cases during
          development. A match needs the right status, amount within budget,
          deadline and signers. For exclusions or incomplete records we check
          the status alone.
        </p>
        <p>
          Both checks get the same inputs, including earlier spending. Only the
          edition dates change. Following policy dates requires an extra lookup
          and a supported rule format. These invented cases deliberately include
          year boundaries. They don’t measure performance on outside documents
          or real payments.
        </p>
        <p>
          The earlier study tests retrieval, model responses and access on a
          different document set.
        </p>
      </details>
      <div className="cv-list-header">
        <strong>Inspect a claim</strong>
        <label className="cv-tick">
          <input
            type="checkbox"
            checked={filter}
            onChange={() => saveVisit({ selection: null, different: !filter })}
          />
          Only differences
        </label>
      </div>
      <div ref={list}>
        {rows.map((row, i) =>
          filter && row.baseline === row.pass ? null : (
            <Case
              expanded={visit.selection === i}
              toggle={() =>
                saveVisit({
                  ...visit,
                  selection: visit.selection === i ? null : i,
                })
              }
              row={row}
              index={i}
              load={load}
              key={i}
            />
          ),
        )}
      </div>
    </Sheet>
  );
}
