import { z } from "zod";

const coordinate = z.number().int().min(0).max(820);
const paragraph = z
  .object({
    top: coordinate,
    bottom: coordinate,
    text: z.string().min(1),
  })
  .refine((row) => row.bottom > row.top);
const article = z.object({
  page: z.number().int().positive(),
  name: z.string().min(1),
  chapter: z.string().min(1),
  section: z.string().regex(/^\d+\.\d+$/),
  passages: z.array(paragraph).min(1),
});
const issue = z
  .object({
    file: z.string().regex(/^[a-z0-9-]+\.pdf$/),
    code: z.string().min(1),
    title: z.string().min(1),
    pages: z.number().int().positive(),
    from: z.iso.date(),
    until: z.iso.date(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    articles: z.array(article).min(1),
  })
  .refine(
    (book) =>
      book.until >= book.from &&
      book.articles.every((a) => a.page <= book.pages),
  );

export const archive = z
  .array(issue)
  .min(1)
  .refine((books) => new Set(books.map((b) => b.file)).size === books.length);

export type Issue = z.infer<typeof issue>;
export type Source = {
  book: Issue;
  article: z.infer<typeof article>;
  paragraph: z.infer<typeof paragraph>;
};

export function passages(books: Issue[]): Source[] {
  return books.flatMap((book) =>
    book.articles.flatMap((article) =>
      article.passages.map((paragraph) => ({ book, article, paragraph })),
    ),
  );
}

export function edition(book: Issue) {
  return book.from.slice(0, 4) + "–" + book.until.slice(0, 4);
}

export function words(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
}

export function terms(text: string) {
  return words(text)
    .split(" ")
    .filter(
      (t) =>
        t &&
        !/^(?:a|the|of|on|to|is|it|for|i|do|my|how|can|what|an|in|which|and|are|with|does)$/.test(
          t,
        ),
    );
}

// Every paragraph is searchable, including examples and non-binding explanations.
// Numerical decisions have stricter requirements than ranked search results.
export function fullText(books: Issue[]) {
  return rank(
    passages(books).map((source) => {
      const { book, article, paragraph } = source;
      const context = [
        book.code,
        book.title,
        book.from.slice(0, 4),
        book.until.slice(0, 4),
        article.chapter,
        article.name,
      ].join(" ");
      return { source, id: book.file, context, text: paragraph.text };
    }),
  );
}

export function rank<T>(
  parts: { source: T; id: string; context: string; text: string }[],
) {
  const frequency = new Map<string, number>();
  const entries = parts.map(({ source, id, context, text }) => {
    const body = words(text);
    const tokens = terms(context + " " + body);
    const counts = new Map<string, number>();
    for (const term of tokens) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const term of counts.keys())
      frequency.set(term, (frequency.get(term) ?? 0) + 1);
    return { source, id, counts, body, length: tokens.length };
  });
  const average = entries.reduce((n, e) => n + e.length, 0) / entries.length;
  return (query: string, within?: string) => {
    const phrase = words(query);
    const tokens = terms(query);
    const targets = [...new Set(tokens.length ? tokens : phrase.split(" "))];
    const results = [];
    for (const { source, id, counts, body, length } of entries) {
      if (within && id !== within) continue;
      let score = 0,
        matched = 0;
      for (const token of targets) {
        const tf = counts.get(token) ?? 0;
        if (!tf) continue;
        matched++;
        const df = frequency.get(token) ?? 0;
        score +=
          (Math.log(1 + (entries.length - df + 0.5) / (df + 0.5)) * tf * 2.2) /
          (tf + 1.2 * (0.25 + (0.75 * length) / average));
      }
      if (
        !matched &&
        phrase &&
        (tokens.length || !(" " + body + " ").includes(" " + phrase + " "))
      )
        continue;
      if (phrase && (" " + body + " ").includes(" " + phrase + " "))
        score *= 1.75;
      results.push({ source, score, matched });
    }
    return results
      .sort((a, b) => b.matched - a.matched || b.score - a.score)
      .map((row) => row.source);
  };
}
