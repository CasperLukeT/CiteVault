import { type Issue, passages, type Source, words } from "./archive";

type Basis = "purchase" | "invoice";
type Rule =
  | { kind: "product"; item: string; aliases: string[]; covered: boolean }
  | { kind: "ownership" }
  | { kind: "timing"; basis: Basis }
  | { kind: "limit"; period: "monthly" | "annual"; amount: number }
  | { kind: "deadline"; anchor: Basis; days: number }
  | { kind: "approval"; first: string; extra: string; threshold: number }
  | { kind: "exception"; name: string; increase: number; days: number }
  | { kind: "proof"; papers: string };
export type Fact = Rule & { group: string; source: Source };
export type Clause<K extends Rule["kind"]> = Extract<Fact, { kind: K }>;

export function cents(value: string) {
  const found = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim());
  return found
    ? Number(found[1]) * 100 + Number((found[2] ?? "").padEnd(2, "0"))
    : NaN;
}

// Only the first, boxed paragraph may declare a rule. The surrounding
// instructions and worked examples stay available in the full-text search.
function capture(match: RegExpExecArray, index: number) {
  const value = match[index];
  if (value === undefined) throw new Error("Missing clause capture");
  return value;
}

function read(source: Source): Fact | null {
  const { text } = source.paragraph;
  const product =
    /^(.+?) (qualifies for|is excluded from) the ([^.,]+) budget\. Also listed as ([^.]+)\.$/.exec(
      text,
    );
  if (product)
    return {
      source,
      group: capture(product, 3),
      kind: "product",
      item: capture(product, 1),
      covered: product[2] === "qualifies for",
      aliases: capture(product, 4).split(", "),
    };
  const subject = /^For ([^,]+), (.+)$/.exec(text);
  if (!subject) return null;
  const common = { source, group: capture(subject, 1) };
  const rule = capture(subject, 2);
  if (rule === "company-issued items are excluded.")
    return { ...common, kind: "ownership" };
  const timing =
    /^use the (purchase|invoice) date to select the spending limit, deadline and exception\. Use the filing date for approval and receipts\.$/.exec(
      rule,
    );
  if (timing) return { ...common, kind: "timing", basis: timing[1] as Basis };
  const limit =
    /^the (monthly|annual) limit is USD (\d{1,9}(?:\.\d{1,2})?)\.$/.exec(rule);
  if (limit)
    return {
      ...common,
      kind: "limit",
      period: limit[1] as "monthly" | "annual",
      amount: cents(capture(limit, 2)),
    };
  const deadline =
    /^file within (\d{1,3}) calendar days of (purchase|invoice)\. Count from the next day\.$/.exec(
      rule,
    );
  if (deadline)
    return {
      ...common,
      kind: "deadline",
      days: Number(deadline[1]),
      anchor: deadline[2] as Basis,
    };
  const approval =
    /^([^.]+) signs up to USD (\d{1,9}(?:\.\d{1,2})?)\. Above that, ([^.]+) must also sign\.$/.exec(
      rule,
    );
  if (approval)
    return {
      ...common,
      kind: "approval",
      first: capture(approval, 1),
      threshold: cents(capture(approval, 2)),
      extra: capture(approval, 3),
    };
  const exception =
    /^a signed ([^.]+) adds USD (\d{1,9}(?:\.\d{1,2})?) to the limit and (\d{1,3}) calendar days to file\.$/.exec(
      rule,
    );
  if (exception)
    return {
      ...common,
      kind: "exception",
      name: capture(exception, 1),
      increase: cents(capture(exception, 2)),
      days: Number(exception[3]),
    };
  const proof = /^attach ([^.]+)\.$/.exec(rule);
  if (proof) return { ...common, kind: "proof", papers: capture(proof, 1) };
  return null;
}

export function buildRules(books: Issue[]) {
  const facts: Fact[] = [];
  const products: Clause<"product">[] = [];
  const names = new Map<string, Clause<"product">[]>();
  for (const source of passages(books)) {
    if (source.article.passages[0] !== source.paragraph) continue;
    const fact = read(source);
    if (!fact) continue;
    facts.push(fact);
    if (fact.kind === "product") {
      products.push(fact);
      for (const name of new Set([fact.item, ...fact.aliases].map(words))) {
        names.set(name, [...(names.get(name) ?? []), fact]);
      }
    }
  }
  products.sort((a, b) => a.item.localeCompare(b.item, "en"));
  return { facts, products, names };
}
export type Rules = ReturnType<typeof buildRules>;
