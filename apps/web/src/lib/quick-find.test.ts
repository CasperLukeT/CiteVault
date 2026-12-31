import { expect, it } from "vitest";
import type { Policy } from "./policy";
import { searchShortcuts, shortcuts } from "./quick-find";

const entry: Policy = {
  code: "HR-104",
  family: "remote-work",
  title: "Remote Work Policy",
  department: "hr",
  min_role: "employee",
  version: 2,
  status: "active",
  effective_from: "2026-01-01",
  file_sha256: "f".repeat(64),
  page_count: 2,
  id: "8c37e513-bfa5-41bc-be57-53f68bdd7168",
  source_type: "pdf",
};
const previous = {
  ...entry,
  id: "976327b5-c849-499a-8d0b-c6f966e27997",
  version: 1,
  status: "superseded",
} satisfies Policy;

it("finds versions by policy code with or without separators", () => {
  const items = shortcuts([entry, previous], "employee");
  expect(searchShortcuts(items, " HR104  v1 ").map((i) => i.to)).toEqual([
    { kind: "document", item: previous },
  ]);
  expect(searchShortcuts(items, "hr-104 current pdf").map((i) => i.to)).toEqual(
    [{ kind: "document", item: entry }],
  );
  expect(searchShortcuts(items, "Remote‐work superseded")[0]?.to.item).toBe(
    previous,
  );
});

it("keeps local document names out of an empty catalog", () => {
  const items = shortcuts([], "employee");
  expect(searchShortcuts(items, "Remote Work Policy")).toHaveLength(0);
  expect(searchShortcuts(items, "Switch to Employee")).toHaveLength(0);
  expect(searchShortcuts(items, "manager")[0]?.to).toEqual({
    kind: "role",
    item: "manager",
  });
  expect(searchShortcuts(items, "answer quality")[0]?.to).toEqual({
    kind: "report",
    item: "#results/answers",
  });
  expect(searchShortcuts(items, "monthly allowance")[0]?.to.kind).toBe(
    "question",
  );
  expect(searchShortcuts(items, "   ")).toEqual(items);
});
