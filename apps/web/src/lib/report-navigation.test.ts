import { describe, expect, it } from "vitest";
import { readPosition } from "./report-navigation";

describe("report links", () => {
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
