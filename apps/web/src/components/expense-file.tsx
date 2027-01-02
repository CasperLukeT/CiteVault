"use client";

import {
  ArrowRight,
  ArrowUpRight,
  CirclePlay,
  FileText,
  FolderOpen,
  ScanLine,
  X,
} from "lucide-react";
import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  checkPurchase,
  precedingDay,
  usd,
  type Allowances,
  type Allowance,
  type Balance,
} from "@/lib/allowance";
import { basePath, displayDate, replay } from "@/lib/policy";
import { focusTrigger, useModal } from "@/lib/dialog";
import { visitReport } from "@/lib/report-navigation";
import { Brand } from "./brand";
import { Inspector } from "./inspector";
import "./expense-file.css";

export function CoverHeader({ resultsHref }: { resultsHref: string }) {
  return (
    <header className="head">
      <a href="#claim" aria-label="CiteVault expense desk">
        <Brand />
      </a>
      <nav aria-label="Explore CiteVault">
        <a className="open" href="#workspace">
          Explore questions <ArrowUpRight size={17} />
        </a>
        <a href={resultsHref} className="full-report" onClick={visitReport}>
          Full report <ArrowRight size={17} />
        </a>
      </nav>
    </header>
  );
}

type Props = {
  rules: Allowances | undefined;
  earlier: boolean;
  setEarlier: (value: boolean) => void;
  onCompare: () => void;
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function Receipt({
  rule,
  balance,
  date,
}: {
  rule: Allowance;
  balance: Balance;
  date: string;
}) {
  const over = balance.excess > 0n;
  return (
    <div className="stub">
      <div className="receipt">
        <div className="receipt-in">
          <div className="store">
            <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
              <path
                fill="currentColor"
                d="M16 0l3.6 9.5L29 3l-5.8 10.1 8.8 3.6-9.4 3L29 29l-10.2-6.2L16 32l-3.1-9.4L3 29l6-9.7-9-3 9-3L3 3l9.8 6.4z"
              />
            </svg>
            Northstar Labs
          </div>

          <div className="type mono">
            Expense record · {rule.row.document.code}
          </div>
          <div className="item purchase">
            <span>Purchase date</span>{" "}
            <b>{dateFormat.format(new Date(date)).toUpperCase()}</b>
          </div>
          <div className="item">
            <span>Policy version</span> <b>0{rule.row.document.version}</b>
          </div>
          <div className="line" />
          <div className="item cost">
            <span>Purchase</span>
            <b>{usd(balance.price)}.00</b>
          </div>
          <div className="item">
            <span>Monthly limit</span>
            <span>{usd(rule.limit)}.00</span>
          </div>
          <div className="item">
            <span>Already used</span>
            <span>{usd(balance.used)}.00</span>
          </div>
          <div className="line" />
          <div className="difference" role="status" aria-atomic="true">
            <div className="item total">
              <span>{over ? "Excess" : "Left"}</span>
              <b>{usd(over ? balance.excess : balance.remaining)}.00</b>
            </div>
            <div className="stamp" key={date}>
              {over ? "OVER LIMIT" : "WITHIN LIMIT"}
            </div>
          </div>
          <div className="barcode" aria-hidden="true" />
          <div className="serial mono" aria-hidden="true">
            * 0 4 2 0 &nbsp; H R &nbsp; 1 0 4 *
          </div>
        </div>
      </div>
      <PaperClip />
    </div>
  );
}

function PolicySlip({
  rule,
  balance,
  close,
  onCompare,
}: {
  rule: Allowance;
  balance: Balance;
  close: () => void;
  onCompare: () => void;
}) {
  const dialog = useModal();
  const viewer = useRef<HTMLDialogElement>(null);
  const [show, setShow] = useState(false);
  const { row, timing, limit } = rule;
  const over = balance.excess > 0n;
  return (
    <>
      <dialog
        ref={dialog}
        className="policy-slip"
        aria-labelledby="slip-title"
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
      >
        <header>
          <span>Northstar Labs &nbsp; / &nbsp; {row.document.code}</span>
          <button aria-label="Close policy" className="icon" onClick={close}>
            <X size={20} />
          </button>
        </header>
        <div className="slip-body">
          <h2 id="slip-title">{row.document.title}</h2>
          <p className="slip-edition">
            Version {row.document.version} · Effective{" "}
            {displayDate(rule.effective)} · Page {row.page}
          </p>
          <blockquote>“{timing.content.split(". ")[0]}.”</blockquote>
          <dl>
            {[
              ["Expense category", "Remote-work allowance"],
              ["Maximum", "USD " + usd(limit).slice(1)],
              ["Period", "Per month"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <p>
            <strong>
              {usd(over ? balance.excess : balance.remaining)}{" "}
              {over ? "over the limit" : "left this month"}.
            </strong>{" "}
            The {usd(balance.price)} purchase {over ? "exceeds" : "fits"} the{" "}
            {usd(limit)} monthly cap.
          </p>
          <p className="slip-note">
            We assume no earlier spending that month. Finance confirms
            eligibility and reimbursement.
          </p>
          <div className="slip-actions">
            <button
              className="paper-link"
              aria-haspopup="dialog"
              onClick={focusTrigger(() => {
                setShow(true);
                viewer.current?.showModal();
              })}
            >
              <FileText size={17} /> Open PDF · p. {row.page}{" "}
              <ArrowUpRight size={15} />
            </button>
            <a href="#workspace" onClick={onCompare}>
              Compare both policies <ArrowRight size={16} />
            </a>
          </div>
        </div>
      </dialog>
      <dialog
        ref={viewer}
        aria-label="Receipt evidence"
        className="source-modal"
        onClose={() => setShow(false)}
      >
        {show && (
          <Inspector
            selection={{ doc: row.document, match: { source: row } }}
            expanded
            close={() => viewer.current?.close()}
            backLabel="Back to policy"
            onExpand={() => viewer.current?.close()}
          />
        )}
      </dialog>
    </>
  );
}

export function ExpenseFile({ rules, earlier, setEarlier, onCompare }: Props) {
  const [proof, setProof] = useState(false);
  // This illustration belongs to the reviewed pair. A later import must never
  // inherit the printed story or its interpretation of the date rule.
  if (
    !rules ||
    rules.current.effective !== "2026-01-01" ||
    rules.previous.limit !== 50000n ||
    rules.current.limit !== 30000n
  )
    return (
      <main className="loading">
        <h1>Expense file unavailable</h1>
        <p>
          This example needs two versions of the remote work policy. Choose
          Explore questions to see the policies available now.
        </p>
        <a className="text-link" href="#workspace">
          Explore questions <ArrowRight size={17} />
        </a>
      </main>
    );
  const cutoff = rules.current.effective;
  const date = earlier ? precedingDay(cutoff) : cutoff;
  const result = checkPurchase(
    rules,
    { date, price: "420", used: "0" },
    cutoff,
  );
  if ("error" in result)
    return (
      <main className="loading" role="alert">
        {result.error}
      </main>
    );
  const { balance } = result;
  const rule = rules[balance.edition];
  return (
    <>
      <main className="folder" data-edition={rule.row.document.version}>
        <div className="under" aria-hidden="true" />
        <div className="tab mono">
          <FolderOpen className="i" size={18} /> HR-104 / Remote work
        </div>
        <div className="stock">
          <div className="left">
            <div className="tagline mono">
              <span>Northstar Labs</span>
              <i /> Expense file &nbsp; 01
            </div>
            <h1>
              Same bill.
              <br />
              New rule<span>.</span>
            </h1>
            <p className="intro">
              CiteVault answers policy questions and shows the source. The
              monthly limit fell from{" "}
              <b>
                {usd(rules.previous.limit)} to {usd(rules.current.limit)}
              </b>
              . Try both dates on this <b>{usd(balance.price)} receipt</b>.
            </p>
            <div className="picker">
              <div className="sub mono">Change the purchase date</div>
              <div className="dates" role="group" aria-label="Purchase date">
                {[precedingDay(cutoff), cutoff].map((day) => (
                  <button
                    key={day}
                    aria-pressed={day === date}
                    onClick={() => setEarlier(day !== cutoff)}
                  >
                    {displayDate(day)}
                  </button>
                ))}
              </div>
            </div>
            <button
              className="source"
              aria-haspopup="dialog"
              onClick={focusTrigger(() => setProof(true))}
            >
              <ScanLine size={18} /> Check the original policy{" "}
              <ArrowRight size={19} />
            </button>
          </div>
          <div className="annotations" aria-hidden="true">
            <span className="hand1">
              check
              <br />
              the date!
            </span>
            <span className="hand2">
              one day
              <br />
              apart!
            </span>
            <svg
              width="100"
              height="70"
              viewBox="0 0 100 70"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M9 5Q2 26 21 44C34 57 62 60 88 41m-24-1 27-1-11 24" />
            </svg>
          </div>

          <Receipt date={date} rule={rule} balance={balance} />
          <Pencil />
        </div>
      </main>
      <footer className="foot">
        <a href="#claim">
          Check a full claim <ArrowRight size={17} />
        </a>
        <a href="#workspace" className="phone-open">
          Explore questions <ArrowUpRight size={16} />
        </a>
        {replay && (
          <a href={basePath + "/watch/"}>
            <CirclePlay size={16} /> Watch the 40s tour
          </a>
        )}
      </footer>
      {proof &&
        createPortal(
          <PolicySlip
            rule={rule}
            balance={balance}
            close={() => setProof(false)}
            onCompare={onCompare}
          />,
          document.body,
        )}
    </>
  );
}

export function PaperClip() {
  return (
    <svg className="clip" viewBox="0 0 70 170" aria-hidden="true" fill="none">
      <defs>
        <linearGradient id="metal" x1="0" x2="1" y1=".1" y2=".2">
          <stop stopColor="#65655b" />
          <stop offset=".18" stopColor="#f9faf7" />
          <stop offset=".4" stopColor="#868791" />
          <stop offset=".59" stopColor="#e6e9e9" />
          <stop offset=".85" stopColor="#8f9491" />
          <stop offset="1" stopColor="#50545a" />
        </linearGradient>
        <path
          id="wire"
          d="M8 62V37C8 3 57 4 57 37v98c0 26-35 26-35 0V59c0-17 20-17 20 0v57"
        />
      </defs>
      <use
        href="#wire"
        stroke="#484b4b"
        strokeWidth="8"
        strokeLinecap="round"
      />
      <use
        href="#wire"
        stroke="url(#metal)"
        strokeWidth="6.4"
        strokeLinecap="round"
      />
      <use
        href="#wire"
        stroke="#fff9"
        strokeWidth="1.9"
        transform="translate(-1 -2)"
      />
    </svg>
  );
}
export function Pencil() {
  return (
    <div className="pencil" aria-hidden="true">
      <div className="lead"></div>
      <div className="paint"></div>
      <div className="ferrule"></div>
      <div className="rubber"></div>
    </div>
  );
}
