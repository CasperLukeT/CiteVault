import { describe, expect, it } from "vitest";
import { findScenario, replayAnswer, type Recording } from "./policy";

const sample = findScenario("compare");
const library: Recording = {
  persona: "employee",
  documents: [],
  scenarios: {
    compare: {
      request: sample.request,
      trace: {
        embedding: "recorded",
        limit: 20,
        sections_per_search: 2,
        persona: "employee",
        ranking: [1, 2].map((version) => ({
          version,
          omitted: false,
          passages: [],
        })),
      },
      result: {
        status: "abstained",
        answer: "No matching evidence.",
        evidence: [],
      },
    },
  },
};

describe("recording eligibility", () => {
  it("returns an exact recording", () => {
    expect(replayAnswer(library, sample).result.status).toBe("abstained");
  });
  it("binds the trace to the active persona", () => {
    expect(() =>
      replayAnswer({ ...library, persona: "hr_security" }, sample),
    ).toThrow(/scope/);
  });
  it("does not reuse a complete comparison on a missing evidence test", () => {
    expect(() =>
      replayAnswer(library, {
        ...sample,
        request: { ...sample.request, omit_earlier_evidence: true },
      }),
    ).toThrow();
  });
  it("rejects a stale recording with a matching title but different version filters", () => {
    expect(() =>
      replayAnswer(library, {
        ...sample,
        request: {
          ...sample.request,
          scope: {
            mode: "compare",
            family: "remote-work",
            earlier: 1,
            later: 3,
          },
        },
      }),
    ).toThrow();
  });
});
