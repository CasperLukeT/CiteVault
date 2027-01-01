import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { examples, parseFollowUp, totals } from "./follow-up";
import { initialReaders } from "./report-navigation";

const report = parseFollowUp(
  JSON.parse(readFileSync("../../data/eval/transfer/reader.json", "utf8")),
);
const source = JSON.parse(
  readFileSync("../../data/eval/transfer/results.json", "utf8"),
);

function change(id: string) {
  const copy = structuredClone(report);
  const selected = copy.rows.find((row) => row.id === id);
  if (!selected) throw new Error("Missing registered question");
  return { copy, selected };
}

describe("new questions", () => {
  it("distinguishes the required row from the leading hit in the same section", () => {
    const { copy, selected } = change("small-order");
    const target = selected.requires[0];
    if (!target?.neighbor) throw new Error("Missing first hit");
    expect(target.section_ranks).toMatchObject({ fusion: 1, hybrid: 2 });
    expect(target.neighbor.content).toContain("Two quotes");
    expect(selected.assisted.text).toContain("Single quote");
    target.neighbor.section_path = "4.5";
    expect(() => parseFollowUp(copy)).toThrow(/neighbor/);
  });
  it("calculates every reader's totals from its own answers and controls", () => {
    const items = examples(report);
    expect(report.run_id).toBe(source.run_id);
    expect(items).toHaveLength(source.retrieval.hybrid.answerable);
    for (const reader of initialReaders) {
      expect(totals(items, reader)).toEqual({
        complete: source[reader].totals.complete,
        refused: source[reader].totals.refused,
        pairs: source[reader].both_correct,
      });
    }
  });
  it("separates the later wording check from the original measurement", () => {
    const items = examples(report);
    expect(totals(items, "wording")).toEqual({
      complete: 9,
      refused: 12,
      pairs: 6,
    });
    expect(totals(items, "updated")).toEqual({
      complete: 11,
      refused: 12,
      pairs: 7,
    });
    expect(items.filter(({ item }) => item.extract_gap)).toHaveLength(5);
    expect(
      change("loan-files").selected.extract_gap?.split_across_sentences,
    ).toBe(true);
    expect(items.filter(({ control }) => control?.extract_gap)).toHaveLength(3);
    const { copy, selected } = change("laptop-lock-absent");
    const gap = selected.extract_gap;
    if (!gap) throw new Error("Missing check");
    expect(gap.terms).toEqual(["phone"]);
    expect(selected.offline.outcome).toBe("overreach");
    expect(selected.updated.outcome).toBe("refused");
    gap.terms = ["tablet"];
    expect(() => parseFollowUp(copy)).toThrow(/offline/);
    gap.terms = ["phone"];
    gap.passage_id = crypto.randomUUID();
    expect(() => parseFollowUp(copy)).toThrow(/offline/);
    selected.extract_gap = null;
    expect(() => parseFollowUp(copy)).toThrow(/offline/);
    const wrong = structuredClone(report);
    wrong.offline_check.both_correct++;
    expect(() => parseFollowUp(wrong)).toThrow(/Aggregate/);
  });
  it("rejects a control with a second change or different editions", () => {
    const { copy, selected } = change("small-order-restricted");
    selected.request.question = "Another question?";
    expect(() => parseFollowUp(copy)).toThrow(/condition/);
    const other = change("hire-car-absent");
    other.selected.request.scope = { mode: "current" };
    expect(() => parseFollowUp(other.copy)).toThrow(/condition/);
  });
  it("checks links for answers, omissions, roles and duplicate controls", () => {
    const { copy, selected } = change("office-overlap");
    const key = selected.requires[0]?.any_of[0];
    if (!key) throw new Error("Missing evidence key");
    delete copy.citations[key];
    expect(() => parseFollowUp(copy)).toThrow(/editions/);
    const wrong = change("review-signoff");
    wrong.selected.persona = "employee";
    expect(() => parseFollowUp(wrong.copy)).toThrow(/condition/);
    const duplicate = structuredClone(report);
    duplicate.pairs.push(...report.pairs);
    expect(() => parseFollowUp(duplicate)).toThrow(/repeated/);
    const access = change("lost-evidence");
    access.selected.persona = "employee";
    expect(() => parseFollowUp(access.copy)).toThrow(/role/);
  });
  it("cannot turn an unsupported answer into a pass by changing a label", () => {
    const { copy, selected } = change("laptop-lock-absent");
    selected.local.outcome = "refused";
    expect(() => parseFollowUp(copy)).toThrow(/disagrees/);
    const weak = change("missed-target");
    weak.selected.scores = [1];
    expect(() => parseFollowUp(weak.copy)).toThrow(/decision/);
    const edited = structuredClone(report);
    edited.assisted_over_local.wins += 1;
    expect(() => parseFollowUp(edited)).toThrow(/Aggregate/);
  });
});
