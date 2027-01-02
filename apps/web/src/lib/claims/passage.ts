import { terms, words } from "./archive";

export type Line = {
  text: string;
  top: number;
  bottom: number;
  left: number;
  right: number;
};
export type LocalPassage = {
  page: number;
  pages: number;
  file: File;
  id: string;
  lines: Line[];
  text: string;
};
export type Selection = LocalPassage & Line;

// Find the shortest run of adjacent lines covering the best set of query terms.
// This keeps a passage searchable when a phrase spans a PDF line break.
export function focusLines(passage: LocalPassage, query: string): Selection {
  const { lines } = passage;
  const tokens = terms(query);
  const target = new Set(tokens.length ? tokens : words(query).split(" "));
  const phrase = words(query);
  let best = lines,
    score = 0;
  if (phrase) {
    for (let i = 0; i < lines.length; i++) {
      for (let end = i + 1; end <= lines.length; end++) {
        const span = lines.slice(i, end);
        const text = words(span.map((l) => l.text).join(" "));
        const found = new Set(text.split(" ").filter((t) => target.has(t)));
        const weight =
          found.size +
          ((" " + text + " ").includes(" " + phrase + " ") ? 0.5 : 0);
        if (
          weight > score ||
          (weight > 0 && weight === score && span.length < best.length)
        ) {
          best = span;
          score = weight;
        }
      }
    }
  }
  return {
    ...passage,
    text: best.map((l) => l.text).join(" "),
    left: Math.min(...best.map((l) => l.left)),
    right: Math.max(...best.map((l) => l.right)),
    top: Math.min(...best.map((l) => l.top)),
    bottom: Math.max(...best.map((l) => l.bottom)),
  };
}
