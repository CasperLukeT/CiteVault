import { it, expect } from "vitest";
import type { Policy } from "./policy";
import { historyFor, editionOn, dateSuggestion } from "./policy-date";
import { scopeOptions, resolveScope } from "./search-scope";

function fixture(
  version: number,
  day: string,
  status: Policy["status"],
): Policy {
  return {
    id: "travel-" + version,
    family: "travel",
    code: "FIN-100",
    title: "Travel",
    department: "finance",
    version,
    effective_from: day,
    min_role: "employee",
    source_type: "pdf",
    status,
    page_count: 1,
    file_sha256: "d".repeat(64),
  };
}

const one = fixture(1, "2022-01-05", "superseded");
const two = fixture(2, "2023-12-01", "superseded");
const four = fixture(4, "2023-12-01", "superseded");
const five = fixture(5, "2024-03-01", "active");
const different = {
  ...five,
  id: "other",
  family: "vacation",
  effective_from: "2024-01-01",
};
const contents = [two, five, one, different, four];

it("uses the last approved correction and continues until the next edition", () => {
  for (const rows of [contents, contents.toReversed()]) {
    const history = historyFor(rows, "travel");
    expect(history).toEqual([one, four, five]);
    const read = (day: string) => editionOn(history, day, "2026-03-04");
    expect(read("2022-01-04")).toBeUndefined();
    expect(read("2022-01-05")).toEqual({ doc: one, next: four });
    expect(read("2023-11-30")).toEqual({ doc: one, next: four });
    expect(read("2023-12-01")).toEqual({ doc: four, next: five });
    expect(read("2024-02-29")).toEqual({ doc: four, next: five });
    expect(read("2024-03-01")?.doc).toEqual(five);
    expect(read("2026-03-04")?.doc).toEqual(five);
    expect(read("2026-03-05")).toBeUndefined();
    expect(read("2024-02-30")).toBeUndefined();
    expect(read("2024-03-03T00:00:00")).toBeUndefined();
    expect(read("")).toBeUndefined();
  }
});

it("never silently moves a dated query to a replacement or to another role's library", () => {
  const selected = { key: four.id, effectiveOn: "2024-02-29" };
  const first = resolveScope(contents, scopeOptions(contents), selected);
  expect(first.target?.scope).toEqual({
    mode: "version",
    family: "travel",
    version: 4,
    effective_on: "2024-02-29",
  });
  for (const rows of [
    [different],
    [
      one,
      two,
      fixture(4, "2023-12-01", "superseded"),
      fixture(5, "2024-02-29", "active"),
    ],
    [one, two, five],
  ]) {
    expect(
      resolveScope(rows, scopeOptions(rows), selected).target,
    ).toBeUndefined();
  }
  expect(
    resolveScope(contents, scopeOptions(contents), {
      ...selected,
      key: one.id + "-compare",
    }).target,
  ).toBeUndefined();
  expect(
    resolveScope(contents, scopeOptions(contents), {
      ...selected,
      key: "current",
    }).target,
  ).toBeUndefined();
});

it("suggests a day and editable question only for an unambiguous ending", () => {
  for (const suffix of [
    "on 2024-02-29",
    "on February 29, 2024",
    "as of 29 Feb 2024",
    "on Feb. 29 2024",
  ]) {
    expect(dateSuggestion("What was the cap " + suffix + "?")).toEqual({
      day: "2024-02-29",
      question: "What was the cap?",
    });
  }
  for (const text of [
    "What was the cap on 03/04/2025?",
    "What was the cap on 2023-02-28 and on 2024-02-29?",
    "What changed between March 3, 2025 and the rules as of 1 Jan 2026?",
    "What applied on 03/04/25 or on 2026-03-04?",
    "What was the cap on 2025-02-29?",
    "What was the cap on 31 Sept 2024?",
    "What was the cap on 1 Demo 2024?",
    "What was the cap on a trip?",
    "What changed on 2024-02-29 for a night in Paris?",
    "What was the cap on 0000-01-01?",
    "What was the cap in 2024?",
  ])
    expect(dateSuggestion(text)).toBeUndefined();
});
