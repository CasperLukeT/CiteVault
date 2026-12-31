import { z } from "zod";
import { cents } from "./figures";
import { filingPair } from "./policy-rules";
import { displayDate, type Evidence, type Policy } from "./policy";
import type { Inspection, SearchTrace } from "./stream";

interface Limit {
  effective: string;
  limit: bigint;
}

export interface Allowance extends Limit {
  row: Evidence["source"];
  timing: Evidence["source"];
}

export interface Allowances {
  previous: Allowance;
  current: Allowance;
}

// Only the guided HR-104 example has this reviewed interpretation. A new
// edition or different wording requires a policy owner to check the rule.
const timingRule =
  "Use the purchase date to identify the applicable limit. All amounts are in US dollars. Unused balances expire at the end of each period.";

function allowance(
  row: Evidence | undefined,
  branch: SearchTrace["ranking"][number] | undefined,
  version: number,
): Allowance | undefined {
  const amount = row?.amount;
  if (!row || !amount || !branch || branch.omitted) return;
  const { source } = row;
  const doc = source.document;
  if (
    doc.family !== "remote-work" ||
    doc.code !== "HR-104" ||
    doc.source_type !== "pdf" ||
    doc.version !== version ||
    branch.version !== version ||
    doc.status !== (version === 1 ? "superseded" : "active") ||
    amount.category !== "Remote-work allowance" ||
    amount.currency !== "USD" ||
    amount.period !== "Per month"
  )
    return;
  const paragraphs = branch.passages.filter(
    ({ selected, source: hit }) =>
      selected &&
      hit.document.id === doc.id &&
      hit.section_id === source.section_id &&
      hit.kind === "paragraph",
  );
  const rule = paragraphs[0]?.source;
  if (
    paragraphs.length !== 1 ||
    !rule?.bounds ||
    rule.content !== timingRule ||
    rule.page !== source.page
  )
    return;
  return {
    effective: doc.effective_from,
    limit: cents(amount.value),
    row: source,
    timing: rule,
  };
}

// The stream and replay validators already bind each cited row to selected
// evidence, check the amounts and compare the document metadata to the vault.
export function allowanceRules(
  { result, trace }: Inspection,
  documents: Policy[],
): Allowances | undefined {
  const editions = documents.filter((doc) => doc.family === "remote-work");
  if (
    result.status !== "verified" ||
    !result.difference ||
    editions.length !== 2 ||
    !result.evidence.every(({ source }) =>
      editions.some(
        (doc) =>
          doc.id === source.document.id &&
          doc.status === source.document.status,
      ),
    )
  )
    return;
  const previous = allowance(result.evidence[0], trace.ranking[0], 1);
  const current = allowance(result.evidence[1], trace.ranking[1], 2);
  if (!previous || !current || previous.effective >= current.effective) return;
  return { previous, current };
}

const day = z.iso.date();

export function precedingDay(iso: string): string {
  return addCalendarDays(iso, -1);
}

export function addCalendarDays(iso: string, days: number) {
  const date = new Date(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The filing request is separate from the cap search. Bind both results
// to the same files before applying this interpretation of HR-104.
export function filingEstimate(
  rules: Record<keyof Allowances, Pick<Allowance, "row" | "effective">>,
  search: Inspection,
  purchaseDate: string,
) {
  if (
    !day.safeParse(purchaseDate).success ||
    purchaseDate < rules.previous.effective ||
    search.review?.evidence_rule !== "matched_deadlines"
  )
    return;
  const pair = filingPair(search.result);
  if (!pair) return;
  for (const key of ["previous", "current"] as const) {
    const { source, pattern, text } = pair[key];
    const doc = rules[key].row.document;
    if (
      source.document.id !== doc.id ||
      source.document.file_sha256 !== doc.file_sha256 ||
      !source.bounds ||
      source.heading !== "Filing a claim" ||
      source.content !==
        text + " The employee's manager approves the business purpose." ||
      pattern !==
        "Attach an itemized receipt and submit the claim to Finance within # calendar days of purchase."
    )
      return;
  }
  const item =
    purchaseDate >= rules.current.effective ? pair.current : pair.previous;
  const days = item.daysOrHours;
  return {
    days,
    date: addCalendarDays(purchaseDate, days),
    source: item.source,
  };
}

export function localDay(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function readAmount(input: string): bigint | undefined {
  const value = input.trim();
  if (!/^[0-9]{1,9}([.,][0-9]{1,2})?$/.test(value)) return;
  return cents(value.replace(",", "."));
}

export function usd(value: bigint): string {
  const fraction = value % 100n;
  return (
    "$" +
    (value / 100n).toLocaleString("en-US") +
    (fraction ? "." + String(fraction).padStart(2, "0") : "")
  );
}

export interface Purchase {
  date: string;
  price: string;
  used: string;
}

export interface Balance {
  edition: keyof Allowances;
  price: bigint;
  used: bigint;
  available: bigint;
  within: bigint;
  excess: bigint;
  remaining: bigint;
}

type Check = { balance: Balance } | { field: keyof Purchase; error: string };

export function checkPurchase(
  rules: Record<keyof Allowances, Limit>,
  purchase: Purchase,
  today: string,
): Check {
  const { date } = purchase;
  if (!day.safeParse(date).success)
    return { field: "date", error: "Enter a valid purchase date." };
  if (date < rules.previous.effective)
    return {
      field: "date",
      error:
        "No earlier edition is available. The first one starts on " +
        displayDate(rules.previous.effective) +
        ".",
    };
  if (date > today)
    return {
      field: "date",
      error: "Choose today or an earlier date. Future limits may change.",
    };

  const edition = date >= rules.current.effective ? "current" : "previous";
  const policy = rules[edition];
  const price = readAmount(purchase.price);
  if (!price)
    return {
      field: "price",
      error:
        "Enter a positive price like 420.50. Use up to nine whole digits and two decimals, without thousands separators.",
    };
  const used = readAmount(purchase.used);
  if (used === undefined || used > policy.limit)
    return {
      field: "used",
      error:
        "Enter an amount already used between $0 and " +
        usd(policy.limit) +
        ", with up to two decimal places.",
    };

  const available = policy.limit - used;
  const within = price > available ? available : price;
  return {
    balance: {
      edition,
      price,
      used,
      available,
      within,
      excess: price - within,
      remaining: available - within,
    },
  };
}
