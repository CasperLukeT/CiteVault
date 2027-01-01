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
  ["#results", "Evaluation results", "Search and answer study"],
  ["#results/answers", "Answer quality", "Facts, citations and refusals"],
  ["#results/methods", "Search methods", "Compare evidence retrieval"],
  ["#results/budget", "Candidate budget", "Reranker cost and timing"],
  ["#results/transfer", "New questions", "Answer checks and refusal pairs"],
  ["#results/scale", "Access filters", "Vector search, pgvector and HNSW"],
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
    ...reports.map(([item, title, detail]): Shortcut => ({
      key: item,
      title,
      detail,
      terms: "report results evaluation",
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
