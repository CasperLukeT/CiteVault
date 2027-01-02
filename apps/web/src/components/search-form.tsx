import {
  ArrowUp,
  CalendarDays,
  ChevronDown,
  Layers,
  RotateCcw,
  X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { displayDate, type Policy, type Scenario } from "@/lib/policy";
import { dateSuggestion } from "@/lib/policy-date";
import { focusTrigger } from "@/lib/dialog";
import { PolicyCalendar } from "./policy-calendar";
import {
  current,
  resolveScope,
  scopeOptions,
  type ScopeSelection,
} from "@/lib/search-scope";

export function SearchForm({
  documents,
  family,
  catalog,
  choose,
  live,
  recover,
  editTerm,
}: {
  documents: Policy[];
  family: string | undefined;
  catalog: string;
  choose: (value: Scenario) => void;
  live?: boolean | undefined;
  recover: string | undefined;
  editTerm: string | undefined;
}) {
  const picker = useRef<HTMLSelectElement>(null);
  const question = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
  const [byDate, setByDate] = useState(false);
  const [selection, setSelection] = useState<ScopeSelection>(current);
  const [permission, setPermission] = useState<string>();
  const choices = useMemo(() => scopeOptions(documents), [documents]);
  const { target, ends } = resolveScope(documents, choices, selection);
  const end = ends.find((doc) => doc.id === target?.endId);
  const label =
    end && target?.scope.mode === "compare" && ends.length > 1
      ? end.title + " · v" + target.scope.earlier
      : target?.label;
  const send = permission === catalog;
  const suggestion = dateSuggestion(input || recover || "");
  const pinned = selection.effectiveOn;
  function change(option: ScopeSelection) {
    setSelection({
      key: option.key,
      ...(option.endId ? { endId: option.endId } : {}),
      ...(option.effectiveOn ? { effectiveOn: option.effectiveOn } : {}),
    });
    setPermission(undefined);
  }
  return (
    <>
      <form
        className="ask"
        onSubmit={(event) => {
          event.preventDefault();
          if (input.trim().length < 2 || !target) return;
          choose({
            slug: "custom",
            ...(send && live ? { external: crypto.randomUUID() } : {}),
            label: target.label,
            request: {
              question: input.trim(),
              scope: target.scope,
              omit_earlier_evidence: false,
            },
          });
          setInput("");
          setPermission(undefined);
        }}
      >
        {recover && (
          <div className="correct-scope">
            <strong>{editTerm ? "Question wording" : "Search scope"}</strong>
            {!input && (
              <button
                className="text-link"
                type="button"
                onClick={() => {
                  setInput(recover);
                  setPermission(undefined);
                  if (!editTerm) {
                    picker.current?.focus();
                    return;
                  }
                  const start = recover.indexOf(editTerm);
                  requestAnimationFrame(() => {
                    const field = question.current;
                    if (field && field.value === recover) {
                      field.focus();
                      field.setSelectionRange(start, start + editTerm.length);
                    }
                  });
                }}
              >
                <RotateCcw size={14} />{" "}
                {editTerm ? "Edit question" : "Reuse question"}
              </button>
            )}
          </div>
        )}
        <section className="search-scopes" aria-label="Choose editions">
          <label className="scope-picker">
            <Layers size={14} />
            <span>{label ?? "Choose a policy"}</span>
            <ChevronDown size={13} />
            <select
              ref={picker}
              aria-label="Search scope"
              value={target?.key ?? ""}
              onChange={(event) => {
                const next = choices.find(
                  (option) => option.key === event.target.value,
                );
                if (next) change(next);
              }}
            >
              {!target && (
                <option value="" disabled>
                  Choose a policy
                </option>
              )}
              {choices.map((option) => (
                <option value={option.key} key={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {end && target && ends.length > 1 && (
            <label className="scope-picker scope-end">
              <span>
                vs v{end.version} ·{" "}
                {end.status === "active" ? "Current" : "Previous"}
              </span>
              <ChevronDown size={13} />
              <select
                aria-label="Later version"
                value={end.id}
                onChange={(event) =>
                  change({ key: target.key, endId: event.target.value })
                }
              >
                {ends.map((doc) => (
                  <option value={doc.id} key={doc.id}>
                    v{doc.version} ·{" "}
                    {doc.status === "active" ? "Current" : "Previous"}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="calendar-actions">
            <button
              type="button"
              className="calendar-launch"
              aria-label="Search by date"
              aria-haspopup="dialog"
              onClick={focusTrigger(() => {
                setPermission(undefined);
                setByDate(true);
              })}
            >
              <CalendarDays size={15} />
              {pinned ? displayDate(pinned) : "By date"}
            </button>
            {pinned && (
              <button
                type="button"
                className="icon"
                aria-label="Clear date"
                onClick={() =>
                  change(target ? { key: selection.key } : current)
                }
              >
                <X size={15} />
              </button>
            )}
          </div>
        </section>
        {pinned && !target && (
          <p role="status" className="calendar-stale">
            The selected version no longer covers that day. Check the date
            again.
          </p>
        )}
        {live && (
          <label className="external-option">
            <input
              type="checkbox"
              checked={send}
              onChange={(e) =>
                setPermission(e.target.checked ? catalog : undefined)
              }
            />
            <span>
              Send this question and matching passages to Google Gemini. Use
              fictional data only. Google may review free-tier inputs.
            </span>
          </label>
        )}
        <div className="question-input">
          <input
            ref={question}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            aria-label="Ask about a policy"
            placeholder={
              target?.scope.mode === "compare"
                ? "Ask about a change…"
                : "Ask about a policy…"
            }
            minLength={2}
            maxLength={600}
            required
          />
          <button
            aria-label="Search"
            disabled={input.trim().length < 2 || !target}
            type="submit"
          >
            <ArrowUp size={18} />
          </button>
        </div>
      </form>
      {byDate && (
        <PolicyCalendar
          mode="search"
          documents={documents}
          initialFamily={
            target?.scope.family ??
            documents.find((doc) => doc.id === selection.key)?.family ??
            family
          }
          initialDay={suggestion?.day ?? pinned}
          question={suggestion?.question}
          close={() => setByDate(false)}
          choose={(doc, day) => {
            change({ key: doc.id, effectiveOn: day });
            if (suggestion) setInput(suggestion.question);
            else if (!input && recover) setInput(recover);
            requestAnimationFrame(() => question.current?.focus());
          }}
        />
      )}
    </>
  );
}
