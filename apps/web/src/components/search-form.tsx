import { ArrowUp, ChevronDown, Layers } from "lucide-react";
import { useState } from "react";
import type { Policy, RequestPayload, Scenario } from "@/lib/policy";

interface Option {
  key: string;
  label: string;
  scope: NonNullable<RequestPayload["scope"]>;
}

function options(documents: Policy[]): Option[] {
  const choices: Option[] = [
    {
      key: "current",
      label: "All current policies",
      scope: { mode: "current" },
    },
  ];
  const current = new Map(
    documents.filter((d) => d.status === "active").map((d) => [d.family, d]),
  );
  for (const doc of documents) {
    const { id, family, version, title } = doc;
    const active = current.get(family);
    choices.push({
      key: id,
      label: title + " · v" + version + (active?.id === id ? " (current)" : ""),
      scope: { mode: "version", family, version },
    });
    if (active && active.version > version) {
      choices.push({
        key: id + "-compare",
        label: title + " · v" + version + " vs v" + active.version,
        scope: {
          mode: "compare",
          family,
          earlier: version,
          later: active.version,
        },
      });
    }
  }
  return choices;
}

export function SearchForm({
  documents,
  choose,
  live,
}: {
  documents: Policy[];
  choose: (value: Scenario) => void;
  live?: boolean | undefined;
}) {
  const [input, setInput] = useState("");
  const [scope, setScope] = useState("current");
  const [send, setSend] = useState(false);
  const choices = options(documents);
  const target = choices.find((option) => option.key === scope);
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
        setSend(false);
      }}
    >
      <label className="scope-picker">
        <Layers size={14} />
        <span>{target?.label ?? "Choose a policy"}</span>
        <ChevronDown size={13} />
        <select
          aria-label="Search scope"
          value={scope}
          onChange={(event) => setScope(event.target.value)}
        >
          {choices.map((option) => (
            <option value={option.key} key={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {live && (
        <label className="external-option">
          <input
            type="checkbox"
            checked={send}
            onChange={(e) => setSend(e.target.checked)}
          />
          <span>
            Send this question and matching passages to Google Gemini. Use
            fictional data only. Google may review free-tier inputs.
          </span>
        </label>
      )}
      <div>
        <input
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
