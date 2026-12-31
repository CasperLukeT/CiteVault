import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStudy } from "./study";

const report = parseStudy(
  JSON.parse(readFileSync("../../data/eval/study.json", "utf8")),
);
describe("published answer experiment", () => {
  it("keeps every published case address unique and separate from report sections", () => {
    const first = report.cases[0];
    if (!first) throw new Error("Missing first case");
    for (const id of [
      "answers",
      "methods",
      "cases",
      "budget",
      "case/one",
      "a#b",
      first.id,
    ]) {
      const copy = structuredClone(report);
      const item = copy.cases[1];
      if (!item) throw new Error("Missing test case");
      item.id = id;
      expect(() => parseStudy(copy)).toThrow(/unique case link/);
    }
  });
  it("rejects orphaned citations in a comparison method", () => {
    const edited = structuredClone(report);
    edited.citations = {};
    expect(() => parseStudy(edited)).toThrow(/answer citation/);
  });
  it("binds results to the same selected question and retrieval study", () => {
    expect(report.answers.map((row) => row.id)).toEqual(
      report.cases.map((item) => item.id),
    );
    const sample = structuredClone(report);
    sample.answers.reverse();
    expect(() => parseStudy(sample)).toThrow(/answer cases/);
  });
  it("rejects unearned gains in each arm", () => {
    const edited = structuredClone(report);
    edited.summary.retry.totals.complete += 1;
    expect(() => parseStudy(edited)).toThrow(/answer outcomes/);
    const ref = structuredClone(report);
    ref.summary.generation.valid_references -= 1;
    expect(() => parseStudy(ref)).toThrow(/citation totals/);
  });
  it("keeps a valid pointer separate from evidence of entitlement", () => {
    const item = report.answers.find((row) => row.id === "coffee-budget");
    expect(item?.valid_references).toBe(1);
    expect(item?.checked).toBe(0);
    expect(item?.answer.outcome).toBe("refused");
    expect(item?.without_category.outcome).toBe("overreach");
    expect(item?.policy_evidence).toBeNull();
  });
  it("binds the two rule controls to source links and paired outcomes", () => {
    const forged = structuredClone(report);
    forged.summary.generation.policy_evidence.totals.complete++;
    expect(() => parseStudy(forged)).toThrow(/answer outcomes/);
    const local = structuredClone(report);
    local.summary.generation.policy_evidence.over_local_only.wins--;
    expect(() => parseStudy(local)).toThrow(/paired answers/);
    const missing = structuredClone(report);
    const evidence = missing.answers.find(
      (a) => a.id === "jury-duty",
    )?.policy_evidence;
    if (!evidence) throw new Error("Missing period");
    evidence.result.cited.pop();
    expect(() => parseStudy(missing)).toThrow(/answer citation/);
  });
});
