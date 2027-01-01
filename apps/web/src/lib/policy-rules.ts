import type { EvidenceRule } from "./generated/types.gen";
import type { Answer, RequestPayload } from "./policy";
import type { Inspection } from "./stream";
import { checkTable } from "./table-intervals";

export const ruleNotes = {
  table_interval:
    "The reader checked every range in the table for gaps or overlaps. The first citation gives the matching row. The next two give the instructions and the conditions for using it.",
  unconfirmed_interval:
    "The reader needs a single value and a complete table with its conditions before it can choose a row.",
  lodging:
    "The question specifies both a place and a type of stay. A short list of equivalent terms links it to one nightly cap. Other expenses and eligibility need separate evidence.",
  allowance_period:
    "The table gives the allowance and recipient. The sentence above it specifies how often it applies. Both have separate citations in the same section.",
  matched_deadlines:
    "The filing instructions match word for word apart from the number of days or hours. The application quotes each edition directly.",
  unsupported_period:
    "The leave table does not establish the requested period or unit. The application withheld the row to avoid implying a different allowance.",
  unmatched_details:
    "The local reader checks each part of the question against one sentence or table row and its headings. A paraphrase or a rule that spans two sentences can fail this check.",
} satisfies Record<EvidenceRule, string>;

export function relatedExtract(inspection: Inspection) {
  const gap = inspection.review?.extract_gap;
  if (!gap) return;
  for (const edition of inspection.trace.ranking) {
    const hit = edition.passages.find(
      (row) => row.selected && row.source.passage_id === gap.passage_id,
    );
    if (hit)
      return {
        source: hit.source,
        terms: gap.terms,
        split: gap.split_across_sentences,
      };
  }
}

export function filingPair(result: Answer) {
  const [a, b] = result.evidence;
  if (!a || !b || result.evidence.length !== 2 || result.status !== "linked")
    return;
  const left = a.source,
    right = b.source;
  if (
    left.kind !== "paragraph" ||
    right.kind !== "paragraph" ||
    left.document.family !== right.document.family ||
    left.document.id === right.document.id ||
    left.document.version >= right.document.version ||
    left.section_path !== right.section_path ||
    left.heading !== right.heading
  )
    return;
  const matches = [a, b].map(({ source, index }) => {
    const sentences = source.content
      .split(/(?<=[.!?])\s+/)
      .filter((t) => /\bwithin\b/i.test(t));
    const text = sentences[0];
    if (sentences.length !== 1 || !text) return;
    const time =
      /\bwithin ([1-9]\d{0,3}) ((?:(?:calendar|business|working) )?(?:days?|hours?)) of /i.exec(
        text,
      );
    if (!time?.[1] || !time[2]) return;
    const label =
      "v" + source.document.version + " · " + text + " [" + index + "]";
    const pattern = text.replace(/\bwithin \d+ /i, "within # ");
    return {
      text,
      pattern,
      label,
      daysOrHours: Number(time[1]),
      unit: time[2],
      source,
      index,
    };
  });
  const [first, second] = matches;
  if (
    !first ||
    !second ||
    first.pattern !== second.pattern ||
    result.answer !== first.label + " " + second.label
  )
    return;
  return { previous: first, current: second };
}

export function validateRule(inspection: Inspection, request: RequestPayload) {
  const { review, result } = inspection;
  const rule = review?.evidence_rule;
  const invalid = () => {
    throw new Error("The local check does not match the cited evidence.");
  };
  if (review?.extract_gap && rule !== "unmatched_details") invalid();
  if (review?.table_lookup && rule !== "table_interval") invalid();
  if (!rule) return;
  const [one, two] = result.evidence;
  if (
    rule === "unsupported_period" ||
    rule === "unmatched_details" ||
    rule === "unconfirmed_interval"
  ) {
    if (
      review.answer_origin !== "refusal" ||
      result.evidence.length ||
      result.status !== "abstained"
    )
      invalid();
    if (rule === "unmatched_details") {
      const gap = relatedExtract(inspection);
      if (
        !gap ||
        review.response ||
        review.verification ||
        review.submitted_sources.length ||
        gap.terms.some(
          (term) => !term.trim() || !request.question.includes(term),
        )
      )
        invalid();
    }
    return;
  }
  if (
    review.answer_origin !== "extraction" ||
    request.omit_earlier_evidence ||
    (review.gate !== "ready" && review.gate !== "weak")
  )
    invalid();
  if (rule === "matched_deadlines") {
    const pair = filingPair(result);
    if (
      request.scope?.mode !== "compare" ||
      !pair ||
      pair.previous.source.document.version !== request.scope.earlier ||
      pair.current.source.document.version !== request.scope.later ||
      pair.current.source.document.family !== request.scope.family
    )
      invalid();
    return;
  }
  if (request.scope?.mode === "compare") invalid();
  if (rule === "table_interval") {
    const point = review.table_lookup;
    if (
      !point ||
      !one ||
      review.response ||
      result.status !== "linked" ||
      review.signals.length
    )
      return invalid();
    const rows = inspection.trace.ranking.flatMap((branch) =>
      branch.passages
        .filter(
          ({ selected, source }) =>
            selected &&
            source.kind === "table_row" &&
            source.section_id === one.source.section_id,
        )
        .map(({ source }) => source),
    );
    checkTable(
      request.question,
      point,
      rows,
      result.evidence.map((e) => e.source),
      result.answer,
    );
    return;
  }
  if (rule === "lodging") {
    if (
      !one?.amount ||
      one.amount.period !== "Per night" ||
      !["Domestic lodging", "International lodging"].includes(
        one.amount.category,
      ) ||
      result.status !== "verified" ||
      result.answer !==
        one.amount.category +
          " in v" +
          one.source.document.version +
          " is " +
          one.amount.currency +
          " " +
          one.amount.value +
          " per night [1]. The cap alone does not establish eligibility."
    )
      invalid();
    return;
  }
  if (
    !one ||
    !two ||
    result.evidence.length !== 2 ||
    result.status !== "linked" ||
    one.source.kind !== "table_row" ||
    two.source.kind !== "paragraph" ||
    one.source.document.id !== two.source.document.id ||
    one.source.section_id !== two.source.section_id ||
    one.source.ordinal <= two.source.ordinal ||
    !two.source.content
      .split(/(?<=[.!?])\s+/)
      .some(
        (t) =>
          /^The listed allowance is per [a-z]+\.$/i.test(t) &&
          result.answer === one.source.content + " [1] " + t + " [2]",
      )
  )
    invalid();
}
