import { words } from "./archive";
import { findItem } from "./note";
import type { Rules } from "./rules";

export const topics = [
  {
    kind: "approval",
    label: "Who signs?",
    pattern:
      /\b(approvals?|approv\w+|signs?|signatures?|manager|authorit\w+|authoris\w+|authoriz\w+)\b/,
  },
  {
    kind: "exception",
    label: "Exceptions",
    pattern: /\b(signed|exceptions?|extensions?|extra|supplement\w*)\b/,
  },
  {
    kind: "deadline",
    label: "Filing deadline",
    pattern: /\b(deadlines?|file|how long|submit|days|due|late|window)\b/,
  },
  {
    kind: "proof",
    label: "What to attach",
    pattern: /\b(proof|attach\w*|paperwork|receipts?|evidence|documents?)\b/,
  },
  {
    kind: "timing",
    label: "Which date?",
    pattern: /\b(date|when|invoice|edition|year)\b/,
  },
  {
    kind: "limit",
    label: "Spending limit",
    pattern: /\b(cost|cap|how much|spend|limits?|budgets?)\b/,
  },
] as const;
export type Topic = (typeof topics)[number]["kind"];

export function related(rules: Rules, query: string, topic?: Topic) {
  const item = findItem(query, rules);
  if (!item) return;
  const matches = rules.products.filter((row) => row.item === item);
  const product = matches[0];
  if (!product || matches.length !== 1) return;
  const tokens = words(query);
  const kind =
    topic ?? topics.find((t) => t.pattern.test(tokens))?.kind ?? "limit";
  const clauses = product.covered
    ? rules.facts
        .filter((f) => f.group === product.group && f.kind === kind)
        .sort((a, b) => b.source.book.from.localeCompare(a.source.book.from))
    : [];
  return { product, kind, clauses };
}
