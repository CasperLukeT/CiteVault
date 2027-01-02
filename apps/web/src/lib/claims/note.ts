import { words } from "./archive";
import { assess, type Request } from "./assess";
import type { Rules } from "./rules";

const months = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
function parseDate(date: string) {
  const [month, day, year] = date.toLowerCase().replace(",", "").split(/\s+/);
  if (!day || !year || !month) return date;
  return [
    year,
    String(months.indexOf(month.slice(0, 3)) + 1).padStart(2, "0"),
    day.padStart(2, "0"),
  ].join("-");
}

export function findItem(text: string, rules: Rules) {
  const note = " " + words(text) + " ";
  const found: { start: number; end: number; name: string }[] = [];
  for (const [name, products] of rules.names) {
    const needle = " " + name + " ";
    let start = note.indexOf(needle);
    while (start >= 0) {
      for (const product of products)
        found.push({ start, end: start + name.length, name: product.item });
      start = note.indexOf(needle, start + name.length);
    }
  }
  const options = new Set(
    found
      .filter(
        (hit) =>
          !found.some(
            (long) =>
              long.start <= hit.start &&
              long.end >= hit.end &&
              long.end - long.start > hit.end - hit.start,
          ),
      )
      .map((hit) => hit.name),
  );
  return options.size === 1 ? ([...options][0] ?? "") : "";
}

// Fill only tagged values. Ambiguous dates and amounts require a decision
// in the form. Never carry inputs over from a previous purchase.
export function readNote(text: string, rules: Rules): Request {
  const result = {
    item: findItem(text, rules),
    price: "",
    used: "",
    purchase: "",
    invoice: "",
    filing: "",
    issued: false,
    signed: false,
  };
  const seen = new Set<string>();
  const tag =
    /\b(bought|purchase[d]?|paid|cost|price|invoice[d]?|bill|filing|file[d]?|submit(?:ted)?|already spent|used|prior spending|spent)\b|(\d{4}-\d\d-\d\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4})\b|(?:\$|\busd\s*)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?!\d|[.,]\d)/gi;
  let date: "purchase" | "invoice" | "filing" | undefined;
  let amount: "price" | "used" | undefined;
  function set(
    key: "purchase" | "invoice" | "filing" | "price" | "used",
    value: string,
  ) {
    result[key] = seen.has(key) ? "" : value;
    seen.add(key);
  }
  for (const match of text.matchAll(tag)) {
    const [, label, when, dollars] = match;
    if (label) {
      if (/^(?:already spent|used|prior spending|spent)$/i.test(label))
        amount = "used";
      else if (/^(?:file|filing|submit)/i.test(label)) date = "filing";
      else if (/^(?:invoice|bill)/i.test(label)) date = "invoice";
      else {
        amount = "price";
        if (!/^(?:price|cost)$/i.test(label)) date = "purchase";
      }
    } else if (when && date) {
      set(date, parseDate(when));
      date = undefined;
    } else if (dollars && amount) {
      set(amount, dollars.replaceAll(",", ""));
      amount = undefined;
    }
  }
  result.issued =
    /\bcompany[- ]issued\b/i.test(text) && !/\b(no|not|never)\b/i.test(text);
  const decision = assess(rules, result);
  result.signed =
    "exception" in decision &&
    !/\b(no|not|never|without|unsigned)\b/i.test(text) &&
    (" " + words(text) + " ").includes(
      " signed " + words(decision.exception.name) + " ",
    );
  return result;
}
