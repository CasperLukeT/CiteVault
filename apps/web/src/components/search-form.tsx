import { ArrowUp, ChevronDown, Layers, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Policy, Scenario } from "@/lib/policy";
import {
  current,
  resolveScope,
  scopeOptions,
  type ScopeSelection,
} from "@/lib/search-scope";

export function SearchForm({
  documents,
  catalog,
  choose,
  live,
  recover,
  editTerm,
}: {
  documents: Policy[];
  catalog: string;
  choose: (value: Scenario) => void;
  live?: boolean | undefined;
  recover: string | undefined;
  editTerm: string | undefined;
}) {
  const picker = useRef<HTMLSelectElement>(null);
  const question = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState("");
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
  function change(option: ScopeSelection) {
    setSelection(
      option.endId
        ? { key: option.key, endId: option.endId }
        : { key: option.key },
    );
    setPermission(undefined);
  }
  return (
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
      </section>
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
  );
}
