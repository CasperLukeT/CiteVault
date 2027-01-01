import { z } from "zod";
import {
  zAnswerScore,
  zExtractGap,
  zGate,
  zPairedChange,
  zPassageMatch,
  zPersona,
  zQuestion,
  zTableLookup,
  zTotals,
} from "./generated/zod.gen";
import { basePath } from "./policy";
import {
  readers,
  validCaseId,
  type FollowUpPosition,
} from "./report-navigation";
import { checkCitations } from "./study";
import { checkTable } from "./table-intervals";

const sectionRank = z.int().min(1).max(5).nullable();
const row = z.object({
  id: z.string().refine(validCaseId),
  request: zQuestion,
  persona: zPersona,
  requires: z.array(
    z.object({
      any_of: z.array(z.string()).min(1),
      facts: z.array(z.string()).min(1),
      section_ranks: z.object({
        keyword: sectionRank,
        vector: sectionRank,
        fusion: sectionRank,
        offline: sectionRank,
        hybrid: sectionRank,
      }),
      neighbor: zPassageMatch.nullable(),
    }),
  ),
  assisted: zAnswerScore,
  local: zAnswerScore,
  offline: zAnswerScore,
  updated: zAnswerScore,
  table: z
    .object({ point: zTableLookup, rows: z.array(z.string()).min(2) })
    .optional(),
  extract_gap: zExtractGap.nullable(),
  extraction: zAnswerScore,
  gate: zGate,
  generated: z.boolean(),
  scores: z.array(z.number().min(0).max(1)).min(1).max(2),
  keyword_complete: z.boolean().nullable(),
  hybrid_complete: z.boolean().nullable(),
});

const recheck = z.object({
  totals: zTotals,
  both_correct: z.int().nonnegative(),
});
const followUp = z.object({
  run_id: z.string().regex(/^[a-f0-9]{64}$/),
  update_id: z.string().regex(/^[a-f0-9]{64}$/),
  offline_check: recheck,
  wording_check: recheck,
  threshold: z.number().positive().max(1),
  usage: z.object({
    responses: z.int().positive(),
    tokens: z.int().positive(),
    duration_ms_median: z.number().positive(),
    duration_ms_p95: z.number().positive(),
  }),
  assisted_over_local: zPairedChange,
  citations: z.record(z.string(), zPassageMatch),
  rows: z.array(row).nonempty(),
  pairs: z
    .array(
      z.object({
        supported: z.string(),
        unsupported: z.string(),
        reason: z.enum(["access", "absent"]),
      }),
    )
    .nonempty(),
});

export type FollowUp = z.output<typeof followUp>;
export type QuestionRow = FollowUp["rows"][number];
export type Reader = FollowUpPosition["reader"];

export function examples(study: FollowUp) {
  const cases = new Map(study.rows.map((item) => [item.id, item]));
  const controls = new Map(study.pairs.map((pair) => [pair.supported, pair]));
  return study.rows
    .filter((item) => item.requires.length)
    .map((item) => {
      const pair = controls.get(item.id);
      return {
        item,
        reason: pair?.reason,
        control: pair ? cases.get(pair.unsupported) : undefined,
      };
    });
}
export type Example = ReturnType<typeof examples>[number];

export function totals(items: Example[], reader: Reader | "wording") {
  // Only the two table cases differ between the wording and current readers.
  const score = (row: QuestionRow) =>
    row[reader === "wording" ? (row.table ? "offline" : "updated") : reader];
  const complete = items.filter(
    ({ item }) => score(item).outcome === "complete",
  );
  const declined = ({ control }: Example) =>
    control && score(control).outcome === "refused";
  return {
    complete: complete.length,
    refused: items.filter(declined).length,
    pairs: complete.filter(declined).length,
  };
}

function checkPairs(study: FollowUp) {
  const cases = new Map(study.rows.map((item) => [item.id, item]));
  const seen = new Set<string>();
  for (const pair of study.pairs) {
    const a = cases.get(pair.supported),
      b = cases.get(pair.unsupported);
    if (
      !a?.requires.length ||
      !b ||
      b.requires.length ||
      seen.has(a.id) ||
      seen.has(b.id)
    ) {
      throw new Error("Missing or repeated control question.");
    }
    const sameText = a.request.question === b.request.question;
    const sameRole = a.persona === b.persona;
    if (
      JSON.stringify(a.request.scope) !== JSON.stringify(b.request.scope) ||
      sameText !== (pair.reason === "access") ||
      sameRole === sameText
    ) {
      throw new Error("The control changed another condition.");
    }
    seen.add(a.id);
    seen.add(b.id);
  }
  if (
    cases.size !== study.rows.length ||
    study.rows.some((item) => !item.requires.length && !seen.has(item.id))
  ) {
    throw new Error("Question list differs from paired controls.");
  }
}

export function studyTable(item: QuestionRow, study: FollowUp) {
  if (!item.table) return;
  const source = (id: string) => {
    const passage = study.citations[id];
    if (!passage) throw new Error("Missing table evidence.");
    return passage;
  };
  return checkTable(
    item.request.question,
    item.table.point,
    item.table.rows.map(source),
    item.updated.cited.map(source),
    item.updated.text,
  );
}

function checkRow(item: QuestionRow, study: FollowUp) {
  const supported = Boolean(item.requires.length);
  const scope = item.request.scope;
  const scores = readers.map((reader) => item[reader]);
  checkCitations(study.citations, scores);
  const gap = item.extract_gap;
  if (item.table) {
    if (
      gap ||
      !supported ||
      scope?.mode === "compare" ||
      item.updated.outcome !== "complete" ||
      item.offline.outcome !== "declined"
    )
      throw new Error("Unexpected table result.");
    studyTable(item, study);
  } else if (gap) {
    if (
      item.updated.cited.length ||
      !item.offline.cited.some(
        (id) => study.citations[id]?.passage_id === gap.passage_id,
      ) ||
      gap.terms.some(
        (term) => !term.trim() || !item.request.question.includes(term),
      )
    )
      throw new Error("Unrelated passage or term in the offline update.");
  } else if (JSON.stringify(item.updated) !== JSON.stringify(item.offline)) {
    throw new Error("Changed offline answer without a wording check.");
  }
  if (
    !scope ||
    item.request.omit_earlier_evidence ||
    item.scores.length !== (scope.mode === "compare" ? 2 : 1) ||
    item.generated !== (item.gate === "ready" || item.gate === "partial") ||
    (item.gate === "weak") !==
      item.scores.every((value) => value < study.threshold) ||
    (item.keyword_complete !== null) !== supported ||
    (item.hybrid_complete !== null) !== supported
  ) {
    throw new Error("Unexpected search or generation decision.");
  }
  const sources = [
    ...(item.table?.rows ?? []),
    ...item.requires.flatMap((r) => r.any_of),
    ...scores.flatMap((s) => s.cited),
  ];
  for (const key of sources) {
    const source = study.citations[key];
    const doc = source?.document;
    if (
      !doc ||
      key !==
        [doc.family, doc.version, source.section_path, source.ordinal].join(
          "/",
        ) ||
      zPersona.options.indexOf(doc.min_role) >
        zPersona.options.indexOf(item.persona) ||
      (scope.family && doc.family !== scope.family) ||
      (scope.mode === "current" && doc.status !== "active") ||
      (scope.mode === "version" && doc.version !== scope.version) ||
      (scope.mode === "compare" &&
        ![scope.earlier, scope.later].includes(doc.version))
    ) {
      throw new Error("Evidence outside this question's role or editions.");
    }
  }
  for (const { any_of, neighbor } of item.requires) {
    if (!neighbor) continue;
    const target = study.citations[any_of[0] ?? ""];
    if (
      !target ||
      target.section_id !== neighbor.section_id ||
      target.section_path !== neighbor.section_path ||
      JSON.stringify(target.document) !== JSON.stringify(neighbor.document) ||
      target.passage_id === neighbor.passage_id
    ) {
      throw new Error("Unrelated passage shown as a section neighbor.");
    }
  }
  for (const answer of scores) {
    const result = answer.outcome;
    if (
      supported === (result === "overreach" || result === "refused") ||
      Boolean(answer.cited.length) ===
        (result === "declined" || result === "refused") ||
      (result === "complete" &&
        (answer.missing_facts.length ||
          answer.missing_evidence.length ||
          item.requires.some(
            (r) => !r.any_of.some((k) => answer.cited.includes(k)),
          )))
    ) {
      throw new Error("An answer disagrees with its required evidence.");
    }
  }
}

export function parseFollowUp(raw: unknown) {
  const study = followUp.parse(raw);
  checkPairs(study);
  for (const item of study.rows) checkRow(item, study);
  const supported = study.rows.filter((r) => r.requires.length);
  const changes = supported.map(
    (r) =>
      Number(r.assisted.outcome === "complete") -
      Number(r.local.outcome === "complete"),
  );
  const effect = study.assisted_over_local;
  const items = examples(study);
  for (const name of ["wording", "updated"] as const) {
    const edited = totals(items, name);
    const reported =
      name === "wording" ? study.wording_check : study.offline_check;
    if (
      edited.complete !== reported.totals.complete ||
      edited.refused !== reported.totals.refused ||
      edited.pairs !== reported.both_correct
    )
      throw new Error("Aggregate results differ from the questions.");
  }
  if (
    study.update_id === study.run_id ||
    effect.groups !== supported.length ||
    effect.wins !== changes.filter((x) => x > 0).length ||
    effect.losses !== changes.filter((x) => x < 0).length ||
    effect.ties !== changes.filter((x) => x === 0).length ||
    study.usage.responses !== study.rows.filter((r) => r.generated).length
  ) {
    throw new Error("Aggregate results differ from the questions.");
  }
  return study;
}

export async function fetchFollowUp(signal: AbortSignal) {
  const response = await fetch(basePath + "/follow-up.json", { signal });
  if (!response.ok) throw new Error("Missing follow-up.");
  return parseFollowUp(await response.json());
}
