import { z } from "zod";
import { words, type Source } from "./archive";
import { type Clause, type Fact, type Rules, cents } from "./rules";

export type Request = {
  item: string;
  price: string;
  used: string;
  purchase: string;
  invoice: string;
  filing: string;
  issued: boolean;
  signed: boolean;
};

export function invalid(input: Request): string | undefined {
  if (!words(input.item)) return "Enter the item on the receipt.";
  if (!(cents(input.price) > 0))
    return "Use a positive price in dollars, with up to two decimal places.";
  if (!(cents(input.used) >= 0))
    return "Enter earlier spending in dollars. Use 0 if there was none.";
  if (
    ![input.purchase, input.invoice, input.filing].every(
      (date) =>
        z.iso.date().safeParse(date).success &&
        date >= "1000-01-01" &&
        date <= "9990-12-31",
    )
  )
    return "Enter all three dates, including the year.";
  if (input.invoice < input.purchase)
    return "The invoice must be on or after the purchase.";
  if (input.filing < input.invoice) return "File on or after the invoice date.";
}

function addDays(date: string, days: number) {
  const current = new Date(date + "T00:00:00Z");
  current.setUTCDate(current.getUTCDate() + days);
  return current.toISOString().slice(0, 10);
}

function active({ source: { book } }: Fact, date: string) {
  return book.from <= date && date <= book.until;
}

const labels = {
  product: "item listing",
  ownership: "ownership rule",
  timing: "date rule",
  limit: "spending limit",
  deadline: "filing window",
  approval: "approval rule",
  exception: "exception rule",
  proof: "receipt requirement",
};

type Hold = {
  status: "review" | "excluded";
  reason: string;
  sources: Source[];
};
class Missing {
  constructor(
    public reason: string,
    public sources: Source[],
  ) {}
}

export function assess(
  rules: Rules,
  input: Request,
  method: "policy" | "filing" = "policy",
) {
  const error = invalid(input);
  if (error) return { status: "review", reason: error, sources: [] } as Hold;
  const price = cents(input.price),
    used = cents(input.used);
  const selected: Source[] = [];
  // The baseline changes only edition selection. It has access to the
  // same paragraphs and uses exactly the same budget and due-date math.
  function one<K extends Fact["kind"]>(
    kind: K,
    pool: Fact[],
    date: string,
    group?: string,
  ): Clause<K> {
    const stamp = method === "filing" ? input.filing : date;
    const dateLabel = day(stamp);
    const matches = pool.filter(
      (row): row is Clause<K> =>
        row.kind === kind &&
        (!group || row.group === group) &&
        active(row, stamp),
    );
    const [match, second] = matches;
    if (!match || second) {
      const what = group ?? input.item.trim();
      throw new Missing(
        matches.length
          ? "More than one " +
              labels[kind] +
              " applies to " +
              what +
              " on " +
              dateLabel +
              "."
          : "No " +
              labels[kind] +
              " found for " +
              what +
              " on " +
              dateLabel +
              ".",
        [...matches.map((m) => m.source), ...selected],
      );
    }
    selected.push(match.source);
    return match;
  }
  try {
    const product = one(
      "product",
      rules.names.get(words(input.item)) ?? [],
      input.purchase,
    );
    const group = product.group;
    if (!product.covered)
      return {
        status: "excluded",
        reason:
          product.item +
          " is explicitly excluded from the " +
          group +
          " budget.",
        sources: selected,
      } as Hold;
    const ownership = one("ownership", rules.facts, input.purchase, group);
    if (input.issued)
      return {
        status: "excluded",
        reason: "The " + group + " budget excludes company-issued items.",
        sources: selected,
      } as Hold;
    const timing = one("timing", rules.facts, input.purchase, group);
    const spending = method === "filing" ? input.filing : input[timing.basis];
    const limit = one("limit", rules.facts, spending, group);
    const deadline = one("deadline", rules.facts, spending, group);
    const exception = one("exception", rules.facts, spending, group);
    const approval = one("approval", rules.facts, input.filing, group);
    const proof = one("proof", rules.facts, input.filing, group);
    const total = limit.amount + (input.signed ? exception.increase : 0);
    const balance = Math.max(0, total - used);
    const within = Math.min(price, balance);
    const days = deadline.days + (input.signed ? exception.days : 0);
    const due = addDays(input[deadline.anchor], days);
    const late = input.filing > due;
    const signers =
      price > approval.threshold
        ? [approval.first, approval.extra]
        : [approval.first];
    return {
      status: late
        ? ("late" as const)
        : within === price
          ? ("full" as const)
          : within
            ? ("partial" as const)
            : ("spent" as const),
      group,
      spending,
      product,
      ownership,
      timing,
      limit,
      deadline,
      exception,
      approval,
      proof,
      total,
      used,
      balance,
      price,
      within,
      over: price - within,
      days,
      due,
      signers,
      late,
      sources: selected,
    };
  } catch (error) {
    if (error instanceof Missing)
      return {
        status: "review",
        reason: error.reason,
        sources: error.sources,
      } as Hold;
    throw error;
  }
}
export type Decision = ReturnType<typeof assess>;
export type Calculation = Exclude<Decision, Hold>;

export function money(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value % 100 === 0 ? 0 : 2,
  }).format(value / 100);
}

export function day(
  iso: string,
  style: "medium" | "short" | "period" = "medium",
) {
  const date = new Date(iso + "T00:00:00Z");
  return date.toLocaleDateString("en-US", {
    month: style === "period" ? "long" : "short",
    ...(style !== "period" && { day: "numeric" }),
    ...(style !== "short" && { year: "numeric" }),
    timeZone: "UTC",
  });
}

export function period(calc: Calculation) {
  return calc.limit.period === "monthly"
    ? day(calc.spending, "period")
    : calc.spending.slice(0, 4);
}
