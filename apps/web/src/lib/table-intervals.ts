import type { TableKind, TableLookup } from "./generated/types.gen";
import { cents } from "./figures";
import type { Evidence } from "./policy";

type PassageMatch = Evidence["source"];

export interface Band {
  source: PassageMatch;
  label: string;
  left: string;
  right: string;
  // Both ends are inclusive in the browser. The API uses an exclusive stop.
  first: number;
  last: number | null;
}

function mismatch(): never {
  throw new Error("Cannot verify the range and its policy conditions.");
}

const years =
  "zero one two three four five six seven eight nine ten eleven twelve".split(
    " ",
  );
const money = /^(?:[1-9]\d{0,2}(?:,\d{3}){1,3}|0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

export function readUnits(kind: TableKind, input: string): number | undefined {
  const clean = input.trim();
  if (kind === "service")
    return /^(?:0|[1-9]\d?)$/.test(clean) ? Number(clean) : undefined;
  if (!money.test(clean)) return;
  const amount = Number(cents(clean.replaceAll(",", "")));
  if (amount > 0) return amount;
}

function checkLiteral(question: string, point: TableLookup) {
  const value = point.literal;
  const index = question.indexOf(value);
  const before = question.slice(0, index);
  const after = question.slice(index + value.length);
  const rest = (before + " " + after).replace(
    /\b(?:on|as of)\s+(?:january\s+1(?:st)?|1\s+january)\b/gi,
    "",
  );
  if (
    index < 0 ||
    /[\w+-]$/.test(before) ||
    /^(?:\w|[.,]\d)/.test(after) ||
    /[\d$]|\byears\b|\bone\s+(?:completed )?year\b/i.test(rest) ||
    rest.includes(value)
  )
    mismatch();
  const match =
    point.kind === "purchase"
      ? /^(?:USD|\$)\s*([\d.,]+)$/i.exec(value)
      : /^([a-z]+|\d+)\s+(?:completed )?years?$/i.exec(value);
  if (!match?.[1]) mismatch();
  const raw = match[1].toLowerCase();
  const parsed =
    readUnits(point.kind, raw) ??
    (point.kind === "service" ? years.indexOf(raw) : -1);
  if (parsed !== point.units) mismatch();
}

function bound(kind: TableKind, value: string) {
  return readUnits(kind, value) ?? mismatch();
}

export function readBand(kind: TableKind, source: PassageMatch): Band {
  const text = source.content;
  if (source.kind !== "table_row" || !source.bounds) mismatch();
  if (kind === "purchase") {
    const row =
      /^Purchase total: (.+?) \| Approver: ([^|]+) \| Evidence needed: ([^|]+)$/.exec(
        text,
      );
    if (!row?.[1] || !row[2] || !row[3]) mismatch();
    const [label, left, right] = [row[1], row[2], row[3]];
    if (
      [left, right].some(
        (field) =>
          !/^[a-z]+(?:[ -][a-z]+){0,4}$/i.test(field) ||
          /\b(?:except|only|unless|if|when|plus|requires?|excluding|without|pending)\b/i.test(
            field,
          ),
      )
    )
      mismatch();
    const cap = /^Up to USD ([\d.,]+)$/.exec(label);
    const over = /^Over USD ([\d.,]+)(?: to USD ([\d.,]+))?$/.exec(label);
    if (!cap && !over) mismatch();
    const lower = over?.[1],
      upper = cap?.[1] ?? over?.[2];
    return {
      source,
      label,
      left,
      right,
      first: lower ? bound(kind, lower) + 1 : 1,
      last: upper ? bound(kind, upper) : null,
    };
  }
  const row =
    /^Continuous service: (.+?) \| Annual leave: ([1-9]\d* working days) \| Standard notice: ([1-9]\d* working days)$/.exec(
      text,
    );
  if (!row?.[1] || !row[2] || !row[3]) mismatch();
  const [label, left, right] = [row[1], row[2], row[3]];
  const under = /^(?:([1-9]\d?) to )?[Ll]ess than ([1-9]\d?) years$/.exec(
    label,
  );
  const from = /^([1-9]\d?) years or longer$/.exec(label);
  if (!under && !from) mismatch();
  const first = Number(under?.[1] ?? from?.[1] ?? 0);
  return {
    source,
    label,
    left,
    right,
    first,
    last: under ? Number(under[2]) - 1 : null,
  };
}

export function bandAt(rows: Band[], units: number | undefined) {
  if (units === undefined) return;
  return rows.find(
    (row) => row.first <= units && (row.last === null || units <= row.last),
  );
}

const conditions = {
  purchase: {
    title: "Approval matrix",
    note: "Standard purchase only, using the full project total.",
    instruction:
      "Use the purchase total in USD. The approving manager must be independent of the requester.",
    scope:
      "These limits apply to the total purchase price including tax and delivery. A series of orders for the same project counts as one commitment.",
  },
  service: {
    title: "Annual entitlement",
    note: "For full-time staff working a complete calendar year.",
    instruction:
      "Service is measured on January 1. Part-time entitlements follow contracted weekly hours.",
    scope:
      "Allotments below apply to full-time staff for a complete calendar year. People Operations prorates a partial year using days of employment.",
  },
};

// Both the API and the public study must provide enough evidence to reconstruct
// the result. A citation alone does not establish that the number belongs there.
export function checkTable(
  question: string,
  point: TableLookup,
  rows: PassageMatch[],
  cited: PassageMatch[],
  text: string,
): Band[] {
  checkLiteral(question, point);
  const [chosen, instruction, scope] = cited;
  const rule = conditions[point.kind];
  if (
    !chosen ||
    !instruction ||
    !scope ||
    cited.length !== 3 ||
    instruction.kind !== "paragraph" ||
    scope.kind !== "paragraph" ||
    instruction.ordinal !== 0 ||
    scope.ordinal !== 0 ||
    instruction.section_id !== chosen.section_id ||
    instruction.section_path !== chosen.section_path ||
    instruction.heading !== rule.title ||
    scope.section_id === chosen.section_id ||
    scope.section_path !== chosen.section_path.split(".")[0] + ".0" ||
    instruction.content !== rule.instruction ||
    scope.content !== rule.scope ||
    [...rows, ...cited].some(
      (p) =>
        !p.bounds ||
        p.document.id !== chosen.document.id ||
        p.page !== chosen.page,
    ) ||
    text !==
      rule.note +
        " " +
        cited.map((p, i) => p.content + " [" + (i + 1) + "]").join(" ")
  )
    mismatch();
  const bands = rows
    .map((p) => readBand(point.kind, p))
    .sort((a, b) => a.source.ordinal - b.source.ordinal);
  let next: number | null = point.kind === "purchase" ? 1 : 0;
  for (const [i, row] of bands.entries()) {
    if (
      row.source.ordinal !== i + 1 ||
      row.source.section_id !== chosen.section_id ||
      row.source.section_path !== chosen.section_path ||
      row.source.heading !== rule.title ||
      row.first !== next ||
      (row.last !== null && row.last < row.first)
    )
      mismatch();
    next = row.last === null ? null : row.last + 1;
  }
  const picked = bandAt(bands, point.units);
  if (
    next !== null ||
    !picked ||
    picked.source.passage_id !== chosen.passage_id ||
    picked.source.content !== chosen.content
  )
    mismatch();
  return bands;
}
