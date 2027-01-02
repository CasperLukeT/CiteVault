"use client";

import {
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  FileText,
  ReceiptText,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { focusTrigger, useModal } from "@/lib/dialog";
import { createPortal } from "react-dom";
import {
  checkPurchase,
  filingEstimate,
  localDay,
  precedingDay,
  usd,
  type Allowances,
  type Balance,
} from "@/lib/allowance";
import {
  ask,
  findScenario,
  displayDate,
  type Evidence,
  type Recording,
} from "@/lib/policy";
import { Inspector } from "./inspector";
import "./purchase-check.css";

interface Example {
  price: string;
  date: string;
  usedByMonth: Record<string, string>;
}

function example(rules: Allowances): Example {
  return { price: "420", date: rules.current.effective, usedByMonth: {} };
}

interface PurchaseProps {
  rules: Allowances;
  library: Recording;
  catalog: string;
  earlier?: boolean;
}

export function PurchaseCheck({
  rules,
  library,
  catalog,
  earlier,
}: PurchaseProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(() => {
    const initial = example(rules);
    if (earlier) initial.date = precedingDay(initial.date);
    return initial;
  });
  return (
    <>
      <button
        className="try-purchase"
        aria-haspopup="dialog"
        onClick={focusTrigger(() => setOpen(true))}
      >
        <ReceiptText size={15} /> Try a purchase
      </button>
      {open &&
        createPortal(
          <CheckDialog
            rules={rules}
            library={library}
            catalog={catalog}
            value={value}
            update={setValue}
            close={() => setOpen(false)}
          />,
          document.body,
        )}
    </>
  );
}

interface DialogProps extends PurchaseProps {
  value: Example;
  update: (next: Example) => void;
  close: () => void;
}

type ShowPassage = (source: Evidence["source"]) => void;

function CheckDialog({
  rules,
  library,
  catalog,
  value,
  update,
  close,
}: DialogProps) {
  const dialog = useModal();
  const viewer = useRef<HTMLDialogElement>(null);
  const [source, setSource] = useState<Evidence["source"]>();
  const [filing, setFiling] = useState(false);

  const show: ShowPassage = (passage) => {
    setSource(passage);
    viewer.current?.showModal();
  };
  const { price, date, usedByMonth } = value;
  const month = date.slice(0, 7);
  const today = localDay(new Date());
  const used = usedByMonth[month] ?? "0";
  const result = checkPurchase(rules, { price, date, used }, today);
  const error = "field" in result ? result.field : undefined;
  const cutoff = rules.current.effective;

  return (
    <>
      <dialog
        ref={dialog}
        className="purchase-check"
        aria-labelledby="purchase-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <header className="purchase-top">
          <ReceiptText size={18} />
          <span>Purchase check</span>
          <button
            className="purchase-reset"
            onClick={() => update(example(rules))}
          >
            <RotateCcw size={14} /> Reset example
          </button>
          <button
            className="icon"
            aria-label="Close purchase check"
            onClick={close}
          >
            <X size={20} />
          </button>
        </header>
        <div className="purchase-body">
          <h2 id="purchase-title">Remote-work allowance</h2>
          <p>Switch dates to see which limit applies.</p>
          <div className="purchase-grid">
            <div className="purchase-fields">
              <label>
                Purchase date
                <input
                  type="date"
                  min={rules.previous.effective}
                  max={today}
                  value={date}
                  autoComplete="off"
                  aria-invalid={error === "date"}
                  aria-describedby={
                    error === "date" ? "purchase-error" : undefined
                  }
                  onChange={(event) =>
                    update({ ...value, date: event.target.value })
                  }
                />
              </label>
              <div
                className="purchase-presets"
                role="group"
                aria-label="Dates around the policy change"
              >
                {[precedingDay(cutoff), cutoff].map((day) => (
                  <button
                    key={day}
                    aria-pressed={day === date}
                    onClick={() => update({ ...value, date: day })}
                  >
                    {displayDate(day)}
                  </button>
                ))}
              </div>
              <div className="purchase-numbers">
                <label>
                  Purchase price
                  <span className="price-input">
                    <span aria-hidden="true">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={price}
                      aria-invalid={error === "price"}
                      aria-describedby={
                        error === "price" ? "purchase-error" : undefined
                      }
                      onChange={(event) =>
                        update({ ...value, price: event.target.value })
                      }
                    />
                  </span>
                </label>
                <label>
                  Already used
                  <span className="price-input">
                    <span aria-hidden="true">$</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={used}
                      aria-invalid={error === "used"}
                      aria-describedby={
                        error === "used" ? "purchase-error" : "purchase-used"
                      }
                      disabled={error === "date"}
                      onChange={(event) =>
                        update({
                          ...value,
                          usedByMonth: {
                            ...usedByMonth,
                            [month]: event.target.value,
                          },
                        })
                      }
                    />
                  </span>
                </label>
              </div>
              <p id="purchase-used">USD · Prior spending stays in its month.</p>
            </div>
            {"balance" in result ? (
              <Receipt rules={rules} balance={result.balance} show={show} />
            ) : (
              <p role="alert" id="purchase-error">
                {result.error}
              </p>
            )}
          </div>
          <footer>
            {"balance" in result && (
              <div className="filing-check">
                <button
                  className="filing-toggle"
                  aria-expanded={filing}
                  onClick={() => setFiling(!filing)}
                >
                  <CalendarDays size={16} /> When should I file?
                  <ChevronDown size={16} />
                </button>
                {filing && (
                  <FilingDate
                    rules={rules}
                    library={library}
                    catalog={catalog}
                    purchaseDate={date}
                    show={show}
                  />
                )}
              </div>
            )}
            <strong>Estimate only.</strong> Confirm eligibility with Finance.
            Your entries stay in this tab.
          </footer>
        </div>
      </dialog>
      <dialog
        ref={viewer}
        aria-label="Purchase evidence"
        className="source-modal"
        onClose={() => setSource(undefined)}
      >
        {source && (
          <Inspector
            selection={{ doc: source.document, match: { source } }}
            backLabel="Back to purchase"
            expanded
            close={() => viewer.current?.close()}
            onExpand={() => viewer.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}

function FilingDate({
  rules,
  library,
  catalog,
  purchaseDate,
  show,
}: PurchaseProps & { purchaseDate: string; show: ShowPassage }) {
  const item = findScenario("filing");
  const panel = useRef<HTMLDivElement>(null);
  const search = useQuery({
    queryKey: [
      "question",
      library.persona,
      item.request,
      item.external,
      catalog,
    ],
    queryFn: ({ signal }) => ask(library, item, signal),
    refetchOnReconnect: false,
    retry: false,
  });
  const result =
    search.data && filingEstimate(rules, search.data, purchaseDate);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest" });
  }, [search.status]);
  return (
    <div ref={panel} className="filing-result" aria-live="polite">
      {search.isPending ? (
        "Checking each edition…"
      ) : search.isError || !result ? (
        <p>
          The filing window could not be verified for these editions. Check with
          Finance.
        </p>
      ) : (
        <>
          <div>
            <span>Estimated filing date</span>
            <strong>{displayDate(result.date)}</strong>
            <button
              onClick={focusTrigger(() => show(result.source))}
              aria-haspopup="dialog"
            >
              v{result.source.document.version} · {result.days} calendar days{" "}
              <ArrowUpRight size={14} />
            </button>
          </div>
          <p>
            Attach an itemized receipt. We use the policy in force on the
            purchase date and count the next day as day one. Confirm the cutoff
            with Finance.
          </p>
        </>
      )}
    </div>
  );
}

function Receipt({
  rules,
  balance,
  show,
}: {
  rules: Allowances;
  balance: Balance;
  show: ShowPassage;
}) {
  const { edition, excess, remaining, price, used, available, within } =
    balance;
  const { row, timing, limit } = rules[edition];
  const over = excess > 0n;
  const amount = over ? excess : remaining;
  const total = Number(limit + excess);
  const width = (part: bigint) => (100 * Number(part)) / total + "%";
  return (
    <section className="purchase-receipt" aria-label="Monthly allowance">
      <div role="status" aria-atomic="true">
        <p className="receipt-edition">
          {row.document.code} · v{row.document.version} · {usd(limit)} per month
        </p>
        <p className={"receipt-result" + (over ? " over" : "")}>
          <strong>{usd(amount)}</strong>{" "}
          {over ? "over the cap" : "left this month"}
        </p>
        <div className="receipt-bar" aria-hidden="true">
          <span className="already" style={{ width: width(used) }} />
          <span className="allocated" style={{ width: width(within) }} />
          <span className="outside" style={{ width: width(excess) }} />
        </div>
        <dl>
          <div>
            <dt>Available before purchase</dt>
            <dd>{usd(available)}</dd>
          </div>
          <div>
            <dt>Within the cap</dt>
            <dd>
              {usd(within)} of {usd(price)}
            </dd>
          </div>
        </dl>
      </div>
      <div className="receipt-proof">
        <button onClick={focusTrigger(() => show(row))} aria-haspopup="dialog">
          <FileText size={15} /> Monthly cap <ArrowUpRight size={14} />
        </button>
        <button
          onClick={focusTrigger(() => show(timing))}
          aria-haspopup="dialog"
        >
          Why this date? <ArrowUpRight size={14} />
        </button>
      </div>
    </section>
  );
}
