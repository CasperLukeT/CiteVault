import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { replayAnswer, type Recording, type Scenario } from "./policy";
import { parseFollowUp } from "./follow-up";

const rows = parseFollowUp(
  JSON.parse(readFileSync("../../data/eval/transfer/reader.json", "utf8")),
);
const scenario: Scenario = {
  slug: "passage",
  label: "Loan",
  request: {
    question: "Which rental costs USD 240?",
    scope: { mode: "current" },
    omit_earlier_evidence: false,
  },
};

function recording() {
  const ref = Object.values(rows.citations).find(
    (row) =>
      row.document.status === "active" &&
      row.document.min_role === "employee" &&
      row.kind === "paragraph",
  );
  if (!ref) throw new Error("Missing test source");
  const excerpt = "The rental costs USD 240.";
  const heading = "📦 Packaging rules. ";
  const source = { ...ref, content: heading + excerpt };
  const part = {
    start: Array.from(heading).length,
    end: Array.from(source.content).length,
    label_included: true,
    index: 4,
    count: 4,
  };
  const hit = {
    source,
    window: part,
    selected: "direct" as const,
    fts_rank: 1,
    dense_rank: null,
    rrf_rank: 1,
    rrf_score: 1 / 61,
    rerank_rank: 1,
    rerank_score: 0.91,
  };
  const evidence = { index: 1, source, excerpt };
  const scene = {
    request: scenario.request,
    result: {
      status: "linked" as const,
      answer: source.content + " [1]",
      evidence: [evidence],
    },
    trace: {
      persona: "employee" as const,
      embedding: "unavailable" as const,
      limit: 20,
      sections_per_search: 4,
      ranking: [{ version: null, omitted: false, passages: [hit] }],
    },
    review: {
      answer_origin: "extraction" as const,
      gate: "ready" as const,
      submitted_sources: [],
      signals: [],
      response: null,
      verification: null,
    },
  };
  const library: Recording = {
    persona: "employee",
    documents: [source.document],
    scenarios: { passage: scene },
  };
  return { run: () => replayAnswer(library, scenario), part, evidence, scene };
}

it("binds the best scoring part to Unicode offsets in the original passage", () => {
  const { run, part, evidence } = recording();
  expect(run().result.evidence[0]?.excerpt).toBe(evidence.excerpt);
  part.index = part.count + 1;
  expect(run).toThrow(/ranked text/);
  part.index = 2;
  part.end = evidence.source.content.length;
  expect(run).toThrow(/ranked text/);
  part.end = part.start;
  expect(run).toThrow(/ranked text/);
});

it("requires a complete sentence, its full answer and exactly one occurrence", () => {
  const { run, evidence, scene } = recording();
  const text = evidence.excerpt;
  evidence.excerpt = "USD 240.";
  expect(run).toThrow(/excerpt/);
  evidence.excerpt = text.replace("240", "250");
  expect(run).toThrow(/excerpt/);
  evidence.excerpt = text;
  scene.result.answer = text + " [1]";
  expect(run).toThrow(/excerpt/);
  evidence.source.content += " " + text;
  scene.result.answer = evidence.source.content + " [1]";
  expect(run).toThrow(/excerpt/);
});
