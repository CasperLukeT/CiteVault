import { describe, it, expect } from "vitest";
import type { Answer, Evidence, RequestPayload } from "./policy";
import { verifyFigures } from "./figures";

const request: RequestPayload = {
  question: "How did the allowance change?",
  scope: { mode: "compare", family: "remote", earlier: 1, later: 2 },
  omit_earlier_evidence: false,
};

function row(version: number, value: string): Evidence {
  return {
    index: version,
    amount: {
      category: "Allowance",
      currency: "USD",
      value,
      period: "Per month",
    },
    source: {
      document: {
        version,
        id: "document-" + version,
        family: "remote",
        status: version === 1 ? "superseded" : "active",
        min_role: "employee",
        page_count: 2,
        code: "HR-100",
        title: "Remote",
        department: "hr",
        effective_from: "2026-01-01",
        file_sha256: "recorded",
        source_type: "pdf",
      },
      passage_id: "passage-" + version,
      section_id: "section-" + version,
      section_path: "2.1",
      heading: "Expenses",
      bounds: [1, 2, 3, 4],
      ordinal: 0,
      page: 2,
      kind: "table_row",
      content:
        "Expense category: Allowance | Maximum: USD " +
        value +
        " | Period: Per month",
    },
  };
}
function result(
  previous = "500",
  next = "300",
  change = "-200",
  percent: string | null = "-40.0",
): Answer & { evidence: [Evidence, Evidence] } {
  return {
    answer: "Reviewed.",
    status: "verified",
    evidence: [row(1, previous), row(2, next)],
    difference: { change, percent },
  };
}

describe("amounts shown in a comparison", () => {
  it("verifies the table before accepting a delta", () => {
    expect(() => verifyFigures(result(), request)).not.toThrow();
    for (const [field, text] of [
      ["500", "300"],
      ["USD", "EUR"],
      ["Per month", "Per year"],
      ["Allowance", "Book allowance"],
    ] as const) {
      const changed = result();
      const hit = changed.evidence[0].source;
      hit.content = hit.content.replace(field, text);
      expect(() => verifyFigures(changed, request)).toThrow(/cited row/);
    }
    expect(() => verifyFigures(result("500", "300", "-100"), request)).toThrow(
      /amount/,
    );
    expect(() =>
      verifyFigures(result("500", "300", "-200", "-39.0"), request),
    ).toThrow(/percentage/);
  });
  it("uses decimal cents and rounds exact percentage ties to even", () => {
    for (const value of [
      result("1.00", "0.81", "-0.19", "-19.0"),
      result("8", "8.02", "0.02", "0.2"),
      result("8", "8.06", "0.06", "0.8"),
      result("8", "7.94", "-0.06", "-0.8"),
      result("0", "200", "200", null),
    ])
      expect(() => verifyFigures(value, request)).not.toThrow();
    expect(() =>
      verifyFigures(result("0", "200", "200", "0.0"), request),
    ).toThrow(/zero base/);
  });
  it("rejects a missing version, wrong scope or repeated source", () => {
    expect(() =>
      verifyFigures({ ...result(), difference: null }, request),
    ).toThrow();
    expect(() =>
      verifyFigures(result(), { ...request, omit_earlier_evidence: true }),
    ).toThrow();
    expect(() =>
      verifyFigures(result(), { ...request, scope: { mode: "current" } }),
    ).toThrow();
    const duplicate = result();
    duplicate.evidence[1].source.document.id = "document-1";
    expect(() => verifyFigures(duplicate, request)).toThrow();
  });
});
