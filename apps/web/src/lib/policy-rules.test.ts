import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseStudy } from "./study";
import { validateRule, filingPair, relatedExtract } from "./policy-rules";
import { filingEstimate } from "./allowance";
import { findScenario } from "./policy";
import type { Inspection } from "./stream";

const data = parseStudy(
  JSON.parse(readFileSync("../../data/eval/study.json", "utf8")),
);
const request = findScenario("filing").request;

function example(id: string): Inspection {
  const change = data.answers.find((row) => row.id === id)?.policy_evidence;
  if (!change) throw new Error("No case");
  return {
    result: {
      status: "linked",
      answer: change.result.text,
      evidence: change.result.cited.map((key, i) => {
        const source = data.citations[key];
        if (!source) throw new Error("Missing citation");
        return { source: structuredClone(source), index: i + 1 };
      }),
    },
    review: {
      answer_origin: "extraction",
      gate: "weak",
      evidence_rule: change.rule,
      submitted_sources: [],
      signals: [],
      response: null,
      verification: null,
    },
    trace: {
      persona: "employee",
      embedding: "recorded",
      limit: 20,
      sections_per_search: 2,
      ranking: [],
    },
  };
}

it("keeps a failed wording match separate from citations and validates the source and question", () => {
  const sample = example("home-claim-window");
  const [first] = sample.result.evidence;
  if (!first || !sample.review) throw new Error("Missing match");
  const source = first.source;
  const gap = {
    passage_id: source.passage_id,
    terms: ["optical"],
    split_across_sentences: false,
  };
  const query = {
    ...request,
    question: "Filing deadlines for optical expenses?",
  };
  sample.result = {
    answer: "I couldn't verify every detail against the selected passage.",
    status: "abstained",
    evidence: [],
  };
  sample.review = {
    ...sample.review,
    answer_origin: "refusal",
    evidence_rule: "unmatched_details",
    extract_gap: gap,
  };
  const candidate = {
    source,
    fts_rank: 1,
    dense_rank: null,
    rrf_rank: 1,
    rrf_score: 0.01,
    rerank_rank: 1,
    rerank_score: 0.95,
    selected: "direct" as "direct" | null,
  };
  sample.trace.ranking = [
    { version: 1, omitted: false, passages: [candidate] },
  ];
  validateRule(sample, query);
  expect(relatedExtract(sample)).toEqual({
    source,
    terms: ["optical"],
    split: false,
  });
  gap.split_across_sentences = true;
  expect(relatedExtract(sample)?.split).toBe(true);
  const reject = () =>
    expect(() => validateRule(sample, query)).toThrow(/local check/);
  sample.result.evidence.push(first);
  reject();
  sample.result.evidence = [];
  gap.terms = ["altered"];
  reject();
  gap.terms = ["optical"];
  candidate.selected = null;
  reject();
  expect(relatedExtract(sample)).toBeUndefined();
  candidate.selected = "direct";
  gap.passage_id = "unselected";
  reject();
  sample.review.evidence_rule = null;
  reject();
});

describe("calculate only from reconciled editions", () => {
  const baseline = example("home-claim-window");
  const pair = filingPair(baseline.result);
  if (!pair) throw new Error("Filing comparison missing");
  const rules = {
    previous: {
      row: pair.previous.source,
      effective: pair.previous.source.document.effective_from,
    },
    current: {
      row: pair.current.source,
      effective: pair.current.source.document.effective_from,
    },
  };
  const date = "2026-01-01";
  it("keeps the original deadlines attached to their own PDFs", () => {
    validateRule(baseline, request);
    expect(filingEstimate(rules, baseline, date)).toMatchObject({
      days: 45,
      date: "2026-02-15",
    });
    expect(filingEstimate(rules, baseline, "2025-12-31")).toMatchObject({
      days: 30,
      date: "2026-01-30",
    });
    expect(filingEstimate(rules, baseline, "2023-12-31")).toBeUndefined();
    expect(filingEstimate(rules, baseline, "2025-02-29")).toBeUndefined();
  });
  it("rejects a shifted date, an omitted source or a stale file", () => {
    const wrong = structuredClone(baseline);
    wrong.result.answer = wrong.result.answer.replace(
      "45 calendar",
      "75 calendar",
    );
    expect(() => validateRule(wrong, request)).toThrow(/local check/);
    expect(filingEstimate(rules, wrong, date)).toBeUndefined();
    expect(() =>
      validateRule(baseline, { ...request, omit_earlier_evidence: true }),
    ).toThrow(/local check/);
    const stale = structuredClone(rules);
    stale.previous.row.document.file_sha256 = "a".repeat(64);
    expect(filingEstimate(stale, baseline, date)).toBeUndefined();
    const missing = structuredClone(baseline);
    missing.result.evidence.shift();
    expect(filingEstimate(rules, missing, date)).toBeUndefined();
  });
  it("hides the calculator if the surrounding clause changed", () => {
    const changed = structuredClone(baseline);
    const row = changed.result.evidence[0];
    if (!row) throw new Error("Missing evidence");
    row.source.content += " Exceptions apply to these claims.";
    expect(filingEstimate(rules, changed, date)).toBeUndefined();
  });
  it("prevents a leave row from borrowing a frequency in a different section", () => {
    const leave = example("jury-duty");
    const query = {
      question: "Jury duty allowance per event?",
      omit_earlier_evidence: false,
    };
    validateRule(leave, query);
    const intro = leave.result.evidence[1];
    if (!intro) throw new Error("Missing leave note");
    intro.source.section_id = pair.previous.source.section_id;
    expect(() => validateRule(leave, query)).toThrow(/local check/);
  });
});
