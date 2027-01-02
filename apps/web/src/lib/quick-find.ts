import {
  departments,
  people,
  scenarios,
  type Persona,
  type Policy,
  type Scenario,
} from "./policy";
import { zPersona } from "./generated/zod.gen";

export type Destination =
  | { kind: "question"; item: Scenario }
  | { kind: "document"; item: Policy; effectiveOn?: string }
  | { kind: "role"; item: Persona }
  | { kind: "report"; item: string };

export interface Shortcut {
  key: string;
  title: string;
  detail: string;
  terms: string;
  to: Destination;
}

const reports = [
  [
    "#results",
    "Test report",
    "Did search find the whole rule?",
    "evaluation results study summary",
  ],
  [
    "#results/answers",
    "Answer quality",
    "Check the facts and sources",
    "facts citations refusals",
  ],
  [
    "#results/methods",
    "Search methods",
    "Which search found the most?",
    "compare evidence retrieval keyword vector hybrid",
  ],
  [
    "#results/budget",
    "Search speed",
    "Is a longer search worth the wait?",
    "candidate budget reranker cost timing",
  ],
  [
    "#results/transfer",
    "New questions",
    "When should CiteVault decline?",
    "answer checks refusal pairs",
  ],
  [
    "#results/scale",
    "Role access",
    "Which matches can each role see?",
    "access filters vector search pgvector HNSW",
  ],
] as const;

export function shortcuts(documents: Policy[], role: Persona): Shortcut[] {
  return [
    ...scenarios.map((item): Shortcut => ({
      key: "question-" + item.slug,
      title: item.label,
      detail: item.request.question,
      terms: "questions examples",
      to: { kind: "question", item },
    })),
    ...documents.map((item): Shortcut => ({
      key: "document-" + item.id,
      title: item.title + " · v" + item.version,
      detail:
        item.code +
        " · " +
        (item.status === "active" ? "Current" : "Superseded") +
        " · " +
        departments[item.department],
      terms: [
        item.code.replaceAll("-", ""),
        item.source_type,
        item.department,
        "policies documents",
      ].join(" "),
      to: { kind: "document", item },
    })),
    ...reports.map(([item, title, detail, aliases]): Shortcut => ({
      key: item,
      title,
      detail,
      terms: "report results evaluation " + aliases,
      to: { kind: "report", item },
    })),
    ...zPersona.options
      .filter((persona) => persona !== role)
      .map((item): Shortcut => ({
        key: "persona-" + item,
        title: "Switch to " + people[item],
        detail: "View this workspace as " + people[item],
        terms: "role demo persona",
        to: { kind: "role", item },
      })),
  ];
}

const plain = (value: string) =>
  value
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function searchShortcuts(items: Shortcut[], query: string): Shortcut[] {
  const phrase = plain(query);
  if (!phrase) return items;
  const words = phrase.split(" ");
  const scored = items.map((item) => {
    const title = plain(item.title);
    const detail = plain(item.detail);
    const all = [title, detail, plain(item.terms)].join(" ");
    let score = 0;
    for (const word of words) {
      if (!all.includes(word)) return { item, score: -1 };
      score += title.includes(word) ? 4 : detail.includes(word) ? 2 : 1;
    }
    if (title.startsWith(phrase)) score += 8;
    if (detail.startsWith(phrase)) score += 4;
    return { item, score };
  });
  return scored
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.item);
}
