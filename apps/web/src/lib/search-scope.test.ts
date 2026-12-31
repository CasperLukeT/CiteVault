import { expect, it } from "vitest";
import type { Policy } from "./policy";
import {
  current,
  newerPolicy,
  resolveScope,
  scopeOptions,
} from "./search-scope";

function edition(version: number, active = false, family = "travel"): Policy {
  return {
    id: family + "-" + version,
    family,
    title: "Travel",
    code: "FIN-200",
    department: "finance",
    version,
    effective_from: "2026-01-01",
    min_role: "employee",
    source_type: "pdf",
    status: active ? "active" : "superseded",
    page_count: 2,
    file_sha256: "a".repeat(64),
  };
}

it("keeps the original pair when an editor publishes two more editions", () => {
  const first = edition(1);
  const old = scopeOptions([first, edition(2, true)]).find(
    (entry) => entry.scope.mode === "compare",
  );
  if (!old) throw new Error("Missing comparison");
  // A failed v3 never appears in the authorized inventory.
  const docs = [
    edition(5, true),
    edition(4),
    edition(2),
    first,
    edition(8, true, "hr"),
  ];
  const options = scopeOptions(docs);
  const { target, ends } = resolveScope(docs, options, old);
  expect(target?.scope).toEqual(old.scope);
  expect(ends.map((doc) => doc.version)).toEqual([5, 4, 2]);
  expect(newerPolicy(docs, target?.scope)?.version).toBe(5);
  expect(newerPolicy(docs, current.scope)).toBeUndefined();

  const adjusted = resolveScope(docs, options, {
    key: old.key,
    endId: "travel-4",
  });
  expect(adjusted.target?.scope).toEqual({
    mode: "compare",
    family: first.family,
    earlier: 1,
    later: 4,
  });
  expect(
    resolveScope(docs, options, { key: old.key, endId: "hr-8" }).target,
  ).toBeUndefined();
  expect(
    resolveScope(docs, options, { key: old.key, endId: first.id }).target,
  ).toBeUndefined();
});

it("requires a fresh choice if either ID disappears, even under the same title", () => {
  const old = scopeOptions([edition(1), edition(2, true)]).find(
    (entry) => entry.endId,
  );
  if (!old) throw new Error("Missing comparison");
  for (const docs of [
    [edition(1), edition(3, true)],
    [edition(2), edition(3, true)],
    [edition(1), { ...edition(2, true), id: "another-file" }],
  ]) {
    expect(resolveScope(docs, scopeOptions(docs), old).target).toBeUndefined();
  }
});

it("avoids a dropdown entry per possible combination", () => {
  const docs = Array.from({ length: 100 }, (_, index) =>
    edition(index + 1, index === 99),
  );
  expect(scopeOptions(docs)).toHaveLength(200);
});
