import type { Answer, RequestPayload, Evidence } from "./policy";

const expense =
  /^Expense category: ([^|]+) \| Maximum: ([A-Z]{3}) ([0-9]{1,12}(?:\.[0-9]{1,2})?) \| Period: ([^|]+)$/;
export function cents(value: string): bigint {
  const match = /^(-?)([0-9]{1,12})(?:\.([0-9]{1,2}))?$/.exec(value);
  if (!match) throw new Error("Unrecognized amount.");
  return BigInt(match[1] + (match[2] ?? "") + (match[3] ?? "").padEnd(2, "0"));
}

// Compare tenths independently of floating point. The API rounds Decimal ties to even.
function tenths(change: bigint, previous: bigint): bigint {
  const sign = change < 0n ? -1n : 1n;
  const numerator = sign * change * 1000n;
  const quotient = numerator / previous;
  const doubleRemainder = (numerator % previous) * 2n;
  const roundUp =
    doubleRemainder > previous ||
    (doubleRemainder === previous && quotient % 2n === 1n);
  return sign * (quotient + (roundUp ? 1n : 0n));
}

function checkRow({ source, amount }: Evidence) {
  if (!amount) return;
  const match = expense.exec(source.content);
  if (
    source.kind !== "table_row" ||
    !source.bounds ||
    !match?.[3] ||
    match[1]?.trim() !== amount.category ||
    !amount.category ||
    match[2] !== amount.currency ||
    cents(match[3]) !== cents(amount.value) ||
    match[4]?.trim() !== amount.period ||
    !amount.period
  ) {
    throw new Error("A figure does not match its cited row.");
  }
}

export function verifyFigures(answer: Answer, request: RequestPayload) {
  const { difference, evidence, status } = answer;
  for (const [i, entry] of evidence.entries()) {
    if (entry.index !== i + 1) throw new Error("Unexpected citation order.");
    checkRow(entry);
  }
  const [first, second] = evidence;
  const scope = request.scope;
  if (!difference) {
    if (
      status === "verified" &&
      (!first?.amount || evidence.length !== 1 || scope?.mode === "compare")
    )
      throw new Error("Missing verified amount.");
    return;
  }
  const left = first?.amount,
    right = second?.amount;
  if (
    status !== "verified" ||
    !left ||
    !right ||
    !first ||
    !second ||
    evidence.length !== 2 ||
    scope?.mode !== "compare" ||
    request.omit_earlier_evidence ||
    first.source.document.family !== scope.family ||
    second.source.document.family !== scope.family ||
    first.source.document.id === second.source.document.id ||
    first.source.document.version !== scope.earlier ||
    second.source.document.version !== scope.later ||
    scope.earlier >= scope.later ||
    left.category !== right.category ||
    left.currency !== right.currency ||
    left.period !== right.period
  )
    throw new Error("Two comparable editions are required.");
  const old = cents(left.value);
  const delta = cents(right.value) - old;
  if (delta !== cents(difference.change))
    throw new Error("Incorrect change in amount.");
  if (old === 0n) {
    if (difference.percent !== null)
      throw new Error("No percentage is defined for a zero base.");
  } else if (
    difference.percent === null ||
    !/^(-?\d{1,17})\.\d$/.test(difference.percent) ||
    BigInt(difference.percent.replace(".", "")) !== tenths(delta, old)
  ) {
    throw new Error("Incorrect percentage change.");
  }
}
