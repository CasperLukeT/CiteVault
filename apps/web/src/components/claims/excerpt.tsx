import { terms, words } from "@/lib/claims/archive";
export function Excerpt({ text, query }: { text: string; query: string }) {
  const tokens = new Set(terms(query));
  if (!tokens.size) return text;
  return text
    .split(/([\p{L}\p{N}\p{M}]+)/u)
    .map((part, i) =>
      tokens.has(words(part)) ? <mark key={i}>{part}</mark> : part,
    );
}
