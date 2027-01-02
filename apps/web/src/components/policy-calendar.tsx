"use client";

import {
  ArrowRight,
  CalendarDays,
  ChevronDown,
  FileText,
  X,
} from "lucide-react";
import { useState } from "react";
import { useModal } from "@/lib/dialog";
import { precedingDay } from "@/lib/allowance";
import { displayDate, type Policy } from "@/lib/policy";
import { editionOn, historyFor, utcToday } from "@/lib/policy-date";
import "./policy-calendar.css";

interface Props {
  documents: Policy[];
  initialFamily: string | undefined;
  initialDay?: string | undefined;
  question?: string | undefined;
  mode: "search" | "view";
  close: () => void;
  choose: (doc: Policy, day: string) => void;
}

function explainMissingDay(
  first: Policy | undefined,
  day: string,
  today: string,
  hasResult: boolean,
) {
  if (!first) return "Choose a policy to see its published editions.";
  if (!day) return "Enter a calendar date.";
  if (day > today)
    return "Future rules can change. Choose today or an earlier date.";
  if (day < first.effective_from)
    return `No edition covers this day. The first one starts on ${displayDate(first.effective_from)}.`;
  if (!hasResult) return "Enter a valid calendar date.";
  return "This policy changed while you were choosing a day. Reopen Search by date to review the new edition.";
}

export function PolicyCalendar({
  documents,
  initialFamily,
  initialDay,
  question,
  mode,
  close,
  choose,
}: Props) {
  const dialog = useModal();
  const [snapshot] = useState(documents);
  const [family, setFamily] = useState(initialFamily ?? "");
  const [today] = useState(utcToday);
  const [day, setDay] = useState(initialDay ?? today);
  const policies = documents.filter((doc) => doc.status === "active");
  const history = historyFor(documents, family);
  const first = history[0];
  const latest = history.at(-1);
  const options =
    latest && history.length > 1
      ? [precedingDay(latest.effective_from), latest.effective_from]
      : [];
  const result = editionOn(history, day, today);
  const item = result?.doc;
  const previous = editionOn(historyFor(snapshot, family), day, today)?.doc;
  const ready = !!item && item.id === previous?.id;
  function dismiss() {
    dialog.current?.close();
    close();
  }
  return (
    <dialog
      ref={dialog}
      className="policy-calendar"
      aria-label="Search by date"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismiss();
      }}
    >
      <div className="calendar-inner">
        <header>
          <span>
            <CalendarDays size={17} />
            Search by date
          </span>
          <button
            type="button"
            className="icon"
            aria-label="Close date search"
            onClick={dismiss}
          >
            <X size={20} />
          </button>
        </header>
        <div className="calendar-body">
          <h2>Which version applied?</h2>
          <p>
            {options.length === 2
              ? "Try both dates below to see when the rule changed."
              : "Pick a day to see which version applied."}
          </p>
          <div className="calendar-fields">
            <label>
              Policy
              <span>
                <select
                  aria-label="Policy for this date"
                  value={first ? family : ""}
                  onChange={(event) => setFamily(event.target.value)}
                >
                  <option value="" disabled>
                    Choose a policy
                  </option>
                  {policies.map((doc) => (
                    <option key={doc.id} value={doc.family}>
                      {doc.code} · {doc.title}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} />
              </span>
            </label>
            <label>
              Day to check
              <input
                type="date"
                value={day}
                max={today}
                onChange={(event) => setDay(event.target.value)}
              />
            </label>
          </div>
          {options.length > 0 && (
            <div
              className="calendar-switch"
              role="group"
              aria-label="Days around the last change"
            >
              <span>Last change</span>
              {options.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  aria-pressed={day === iso}
                  onClick={() => setDay(iso)}
                >
                  {displayDate(iso)}
                </button>
              ))}
            </div>
          )}
          <div
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={"calendar-result" + (ready ? "" : " empty")}
          >
            {ready && item ? (
              <>
                <span className="calendar-seal" aria-hidden>
                  <FileText size={22} />
                </span>
                <div>
                  <h3>
                    {item.title} · v{item.version}
                  </h3>
                  <p>
                    {result.next ? (
                      <>
                        From <b>{displayDate(item.effective_from)}</b> through{" "}
                        <b>
                          {displayDate(
                            precedingDay(result.next.effective_from),
                          )}
                        </b>
                        .
                      </>
                    ) : (
                      <>
                        Current since <b>{displayDate(item.effective_from)}</b>.
                      </>
                    )}
                  </p>
                  {result.next && (
                    <p>
                      Replaced by v{result.next.version} on{" "}
                      {displayDate(result.next.effective_from)}.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p>{explainMissingDay(first, day, today, !!result)}</p>
            )}
          </div>
          {question && (
            <p className="calendar-question">
              Review before sending <strong>{question}</strong>
            </p>
          )}
          <footer>
            <button type="button" className="calendar-cancel" onClick={dismiss}>
              Cancel
            </button>
            <button
              type="button"
              className="calendar-confirm"
              disabled={!ready}
              onClick={() => {
                if (ready && item) {
                  dismiss();
                  choose(item, day);
                }
              }}
            >
              {mode === "view" && <FileText size={16} />}
              {mode === "view" ? "Open" : "Use"}{" "}
              {ready ? "v" + item.version : "edition"}
              {mode === "search" && " for search"} <ArrowRight size={16} />
            </button>
          </footer>
        </div>
      </div>
    </dialog>
  );
}
