import type { Policy, RequestPayload } from "./policy";
import { editionOn, historyFor } from "./policy-date";

type Scope = NonNullable<RequestPayload["scope"]>;

export interface ScopeSelection {
  key: string;
  endId?: string;
  effectiveOn?: string;
}

interface ScopeOption extends ScopeSelection {
  label: string;
  scope: Scope;
}

export const current: ScopeOption = {
  key: "current",
  label: "All current policies",
  scope: { mode: "current" },
};

// List each possible starting edition once. Only the chosen comparison
// needs a second list, even for a policy with years of revisions.
export function scopeOptions(documents: Policy[]): ScopeOption[] {
  const choices = [current];
  const latest = new Map(
    documents.filter((d) => d.status === "active").map((d) => [d.family, d]),
  );
  const previous = new Map<string, number>();
  for (const { family, status, version } of documents)
    if (status === "superseded")
      previous.set(family, Math.max(version, previous.get(family) ?? 0));
  for (const { id, family, version, title } of documents) {
    const active = latest.get(family);
    choices.push({
      key: id,
      label: title + " · v" + version + (active?.id === id ? " (current)" : ""),
      scope: { mode: "version", family, version },
    });
    if (active && active.version > version) {
      choices.push({
        key: id + "-compare",
        endId: active.id,
        label:
          (previous.get(family) ?? 0) > version
            ? title + " · Compare from v" + version
            : title + " · v" + version + " vs v" + active.version,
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

// The ID of the later edition stays fixed while the user is composing a
// question. A catalog refresh can add choices but cannot change that ID.
export function resolveScope(
  documents: Policy[],
  options: ScopeOption[],
  selection: ScopeSelection,
) {
  const option = options.find((opt) => opt.key === selection.key);
  const scope = option?.scope;
  if (selection.effectiveOn !== undefined) {
    if (!option || scope?.mode !== "version")
      return { target: undefined, ends: [] };
    const period = editionOn(
      historyFor(documents, scope.family),
      selection.effectiveOn,
    );
    if (period?.doc.id !== selection.key)
      return { target: undefined, ends: [] };
    return {
      target: {
        ...option,
        scope: { ...scope, effective_on: selection.effectiveOn },
      },
      ends: [],
    };
  }
  if (!option || scope?.mode !== "compare") return { target: option, ends: [] };
  const ends = documents
    .filter((doc) => doc.family === scope.family && doc.version > scope.earlier)
    .sort((a, b) => b.version - a.version);
  const end = ends.find((doc) => doc.id === selection.endId);
  const target = end
    ? {
        key: option.key,
        endId: end.id,
        label: end.title + " · v" + scope.earlier + " vs v" + end.version,
        scope: { ...scope, later: end.version },
      }
    : undefined;
  return { target, ends };
}

export function newerPolicy(
  documents: Policy[],
  scope: RequestPayload["scope"],
) {
  if (!scope || scope.mode === "current") return;
  const last = scope.mode === "compare" ? scope.later : scope.version;
  return documents.find(
    (doc) =>
      doc.family === scope.family &&
      doc.status === "active" &&
      doc.version > last,
  );
}
