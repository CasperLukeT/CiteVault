import { z } from "zod";
import {
  zEvidence,
  zPassageMatch,
  zPersona,
  zStudySummary,
  zAnswerCase,
} from "./generated/zod.gen";
import { basePath } from "./policy";
import { validCaseId } from "./report-navigation";

const firstPassage = z.object({
  title: z.string(),
  version: z.number(),
  heading: z.string(),
  content: z.string(),
});

const outcome = z.object({
  first: z.string().nullable(),
  found: z.array(z.boolean()),
  complete: z.boolean().nullable(),
});

const entry = z.object({
  id: z.string(),
  question: z.string(),
  persona: zPersona,
  category: z.string(),
  evidence: z.array(zEvidence),
  outcomes: z.record(z.string(), outcome),
  shared: z.number(),
  unique: z.number(),
  dropped: z.array(z.string()),
});

const study = z.object({
  summary: zStudySummary,
  answers: z.array(zAnswerCase),
  citations: z.record(z.string(), zPassageMatch),
  passages: z.record(z.string(), firstPassage),
  cases: z.array(entry).nonempty(),
});
export type Study = z.output<typeof study>;
export type StudyCase = z.output<typeof entry>;
export type Summary = Study["summary"];
export type Sample = Study["answers"][number];

function validateAnswers({ answers, summary, cases }: Study) {
  const { generation, retry } = summary;
  const trials = new Map(retry.trials.map((t) => [t.id, t]));
  const applied = answers.map((a) => trials.get(a.id)?.result ?? a.answer);
  const withRules = answers.map((a) => a.policy_evidence?.result ?? a.answer);
  const rules = generation.policy_evidence;
  if (
    answers.length !== cases.length ||
    generation.retrieval_sha256 !== summary.timings.input_sha256 ||
    answers.some(
      (a, i) =>
        a.id !== cases[i]?.id ||
        a.checked > a.valid_references ||
        a.valid_references > a.submitted,
    ) ||
    answers.filter((a) => a.run).length !== generation.calls ||
    trials.size !== retry.trials.length ||
    retry.trials.some(
      (t) => !answers.find((a) => a.id === t.id && a.gate === "weak"),
    ) ||
    retry.searches !== retry.trials.filter((t) => t.rewrite.used).length ||
    retry.answer_calls !== retry.trials.filter((t) => t.answer_key).length
  )
    throw new Error("The answer cases do not match this retrieval run.");
  for (const key of ["submitted", "valid_references", "checked"] as const) {
    if (generation[key] !== answers.reduce((total, row) => total + row[key], 0))
      throw new Error("The citation totals differ.");
  }
  for (const [scores, totals] of [
    [applied, retry.totals],
    [withRules, rules.totals],
    [answers.map((a) => a.local_only), rules.local_only],
    [answers.map((a) => a.answer), generation.answer],
    [answers.map((a) => a.extraction), generation.extraction],
    [answers.map((a) => a.without_category), generation.without_category],
  ] as const) {
    for (const outcome of [
      "complete",
      "declined",
      "refused",
      "overreach",
      "incomplete",
    ] as const) {
      if (
        scores.filter((s) => s.outcome === outcome).length !== totals[outcome]
      )
        throw new Error("The answer outcomes differ.");
    }
  }
  for (const [field, effect] of [
    ["answer", rules.effect],
    ["local_only", rules.over_local_only],
  ] as const) {
    let wins = 0,
      losses = 0,
      ties = 0;
    for (const [i, row] of answers.entries()) {
      if (!cases[i]?.evidence.length) continue;
      const before = row[field].outcome === "complete";
      const after = withRules[i]?.outcome === "complete";
      if (before === after) ties += 1;
      else if (after) wins += 1;
      else losses += 1;
    }
    if (
      effect.wins !== wins ||
      effect.losses !== losses ||
      effect.ties !== ties
    )
      throw new Error("The paired answers differ.");
  }
}

export const methods = [
  ["fts", "Keyword"],
  ["fts_cover", "Keyword · cover density"],
  ["dense", "Vector"],
  ["rrf", "Hybrid · RRF"],
  ["standard_rank", "Hybrid + reranker"],
  ["reserve_rank", "Top two reserved + reranker"],
  ["union_rank", "Full union + reranker"],
] as const;

export function methodKey(key: string, expand: boolean) {
  return expand ? key.replace(/_rank$/, "") + "_parent" : key;
}

export function checkCitations(
  citations: Study["citations"],
  scores: readonly Sample["answer"][],
) {
  for (const score of scores) {
    const ids = new Set(
      Array.from(score.text.matchAll(/\[(\d+)\]/g), (m) => Number(m[1])),
    );
    if (
      ids.size !== score.cited.length ||
      score.cited.some((key, i) => {
        const source = citations[key];
        return (
          !ids.has(i + 1) ||
          !source ||
          key !==
            [
              source.document.family,
              source.document.version,
              source.section_path,
              source.ordinal,
            ].join("/")
        );
      })
    )
      throw new Error("Missing or mismatched answer citation.");
  }
}

export function parseStudy(payload: unknown): Study {
  const data = study.parse(payload);
  const keys = new Set(data.cases.map((item) => item.id));
  if (
    keys.size !== data.cases.length ||
    [...keys].some((id) => !validCaseId(id))
  ) {
    throw new Error("Every question needs a unique case link.");
  }
  validateAnswers(data);
  const scores = [
    ...data.answers.flatMap((row) => [
      row.answer,
      row.without_category,
      row.extraction,
      row.local_only,
      ...(row.policy_evidence ? [row.policy_evidence.result] : []),
    ]),
    ...data.summary.retry.trials.map((t) => t.result),
  ];
  checkCitations(data.citations, scores);
  const { summary, cases } = data;
  if (
    summary.total !== cases.length ||
    summary.answerable !==
      cases.filter((item) => item.evidence.length > 0).length
  )
    throw new Error("Case totals differ.");
  for (const [name] of methods) {
    for (const expand of [true, false]) {
      const key = methodKey(name, expand);
      const measured = summary.methods[key];
      const matches = cases.map((item) => {
        const result = item.outcomes[key];
        if (
          !result ||
          result.found.length !== item.evidence.length ||
          (result.first !== null && !data.passages[result.first])
        )
          throw new Error("Unexpected evidence.");
        if (
          result.complete !==
          (result.found.length ? result.found.every(Boolean) : null)
        )
          throw new Error("Unexpected coverage.");
        return result;
      });
      if (
        !measured ||
        measured.complete !== matches.filter((row) => row.complete).length ||
        measured.answerable !== summary.answerable
      )
        throw new Error("Summary does not match the evidence.");
    }
  }
  return data;
}

export async function fetchStudy(signal: AbortSignal) {
  const res = await fetch(basePath + "/study.json", { signal });
  if (!res.ok) throw new Error("Missing study.");
  return parseStudy(await res.json());
}
