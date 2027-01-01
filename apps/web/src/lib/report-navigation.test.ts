import { describe, expect, it } from "vitest";
import { followUpPath, readPosition, readers } from "./report-navigation";

describe("report links", () => {
  it("keeps the original and follow-up selections separate on return", () => {
    const sample = readPosition(null, "#results/jury-duty");
    for (const reader of readers) {
      const position = { id: "laptop-lock", reader };
      const link = "#results/" + followUpPath(position);
      const follow = readPosition(sample, link);
      expect(follow).toMatchObject({
        section: "transfer",
        followUp: position,
        sample: "jury-duty",
        href: link,
      });
      const other = readPosition(follow, "#results/phone-ticket");
      expect(readPosition(other, "#results/transfer")).toMatchObject({
        section: "transfer",
        followUp: position,
        sample: "phone-ticket",
      });
    }
  });
  it("rejects malformed or unknown reader paths", () => {
    for (const path of [
      "x/other",
      "x/local/extra",
      "x%2Fz",
      "__proto__",
      "../offline",
    ]) {
      expect(readPosition(null, "#results/transfer/" + path)?.section).toBe(
        "cases",
      );
    }
  });
  it("only opens a report route", () => {
    expect(readPosition(null, "#results-other")).toBeNull();
    expect(readPosition(null, "#results")).toEqual({
      visible: true,
      section: "cases",
      href: "#results",
      sample: "lost-laptop",
    });
  });
  it("remembers a case when leaving a table and returning", () => {
    const sample = readPosition(null, "#results/jury-duty");
    const table = readPosition(sample, "#results/methods");
    const hidden = readPosition(table, "");
    expect(hidden).toMatchObject({
      visible: false,
      section: "methods",
      sample: "jury-duty",
    });
    expect(readPosition(hidden, "#results/methods")).toEqual(table);
    const answers = readPosition(hidden, "#results/answers");
    expect(answers).toMatchObject({
      visible: true,
      section: "answers",
      sample: "jury-duty",
    });
    expect(readPosition(answers, "#results/phone-ticket")).toMatchObject({
      section: "cases",
      sample: "phone-ticket",
    });
  });
});
