import { z } from "zod";
import { zEvidence, zPersona, zStudySummary } from "./generated/zod.gen";
import { basePath } from "./policy";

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
  passages: z.record(z.string(), firstPassage),
  cases: z.array(entry).nonempty(),
});
export type Study = z.output<typeof study>;
export type StudyCase = z.output<typeof entry>;
export type Summary = Study["summary"];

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

export function parseStudy(payload: unknown): Study {
  const data = study.parse(payload);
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
