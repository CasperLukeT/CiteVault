import { assess, type Decision, type Request } from "./assess";
import type { Rules } from "./rules";

type Expected =
  | { status: "review" | "excluded" }
  | {
      status: "full" | "spent" | "partial" | "late";
      within: number;
      due: string;
      signers: string;
    };
type Check = { request: Request; expected: Expected };

function check(
  item: string,
  price: string,
  used: string,
  purchase: string,
  invoice: string,
  filing: string,
  expected: Expected,
  flag?: "signed" | "issued",
): Check {
  return {
    request: {
      item,
      price,
      used,
      purchase,
      invoice,
      filing,
      signed: flag === "signed",
      issued: flag === "issued",
    },
    expected,
  };
}

// Hand-worked examples. Amounts are cents, even in a late case where Finance
// has to review the request. This file is never an input to assess().
export const checks: Check[] = [
  check("Monitor", "420", "120", "2025-12-30", "2026-01-03", "2026-01-27", {
    status: "partial",
    within: 38000,
    due: "2026-01-29",
    signers: "Manager + Finance lead",
  }),
  check(
    "External display",
    "420",
    "120",
    "2025-12-30",
    "2026-01-03",
    "2026-02-04",
    {
      status: "full",
      within: 42000,
      due: "2026-02-04",
      signers: "Manager + Finance lead",
    },
    "signed",
  ),
  check("Monitor arm", "100", "300", "2026-01-01", "2026-01-01", "2026-01-01", {
    status: "spent",
    within: 0,
    due: "2026-02-15",
    signers: "Manager",
  }),
  check("Mouse", "50.21", "12.33", "2024-02-01", "2024-02-02", "2024-03-02", {
    status: "full",
    within: 5021,
    due: "2024-03-02",
    signers: "Manager",
  }),
  check("Online course", "850", "0", "2026-03-01", "2026-03-04", "2026-03-15", {
    status: "full",
    within: 85000,
    due: "2026-04-18",
    signers: "Team lead + Learning director",
  }),
  check("Exam fee", "800", "325", "2025-12-23", "2026-01-01", "2026-01-15", {
    status: "full",
    within: 80000,
    due: "2026-02-15",
    signers: "Team lead",
  }),
  check(
    "Study manual",
    "750",
    "300",
    "2025-12-15",
    "2025-12-20",
    "2026-02-19",
    { status: "late", within: 65000, due: "2026-02-18", signers: "Team lead" },
  ),
  check("Map case", "98", "185", "2025-12-20", "2026-01-03", "2026-01-04", {
    status: "partial",
    within: 7500,
    due: "2026-01-04",
    signers: "Survey lead",
  }),
  check(
    "Measuring wheel",
    "300.01",
    "50",
    "2026-04-01",
    "2026-04-02",
    "2026-04-23",
    {
      status: "late",
      within: 30000,
      due: "2026-04-22",
      signers: "Survey lead + Field director",
    },
  ),
  check(
    "Braille insert",
    "500",
    "200",
    "2025-12-23",
    "2025-12-30",
    "2026-01-18",
    {
      status: "partial",
      within: 35000,
      due: "2026-01-19",
      signers: "Event host",
    },
  ),
  check(
    "Tactile sign",
    "800",
    "0",
    "2026-05-01",
    "2026-05-03",
    "2026-06-09",
    {
      status: "full",
      within: 80000,
      due: "2026-06-09",
      signers: "Event host + Inclusion lead",
    },
    "signed",
  ),
  check(
    "Field recorder",
    "495",
    "310",
    "2025-12-22",
    "2026-01-03",
    "2026-01-25",
    {
      status: "late",
      within: 49500,
      due: "2026-01-24",
      signers: "Producer + Studio controller",
    },
  ),
  check(
    "Memory card",
    "15.50",
    "689",
    "2027-01-01",
    "2027-01-04",
    "2027-01-05",
    { status: "partial", within: 1100, due: "2027-02-03", signers: "Producer" },
  ),
  check("Dictionary", "200", "520", "2025-12-23", "2025-12-31", "2026-01-09", {
    status: "partial",
    within: 8000,
    due: "2026-03-01",
    signers: "Librarian",
  }),
  check(
    "Reference book",
    "201",
    "700",
    "2025-12-29",
    "2026-01-01",
    "2026-02-03",
    {
      status: "partial",
      within: 10000,
      due: "2026-03-02",
      signers: "Librarian + Department head",
    },
  ),
  check("Taxi fare", "100", "120", "2025-12-30", "2026-01-01", "2026-01-14", {
    status: "late",
    within: 6000,
    due: "2026-01-13",
    signers: "Trip owner",
  }),
  check(
    "Bus fare",
    "12.25",
    "213.33",
    "2026-06-09",
    "2026-06-09",
    "2026-06-15",
    {
      status: "partial",
      within: 667,
      due: "2026-06-30",
      signers: "Trip owner",
    },
  ),
  check(
    "Laptop charger",
    "250.01",
    "20",
    "2025-12-31",
    "2026-01-03",
    "2026-02-04",
    {
      status: "full",
      within: 25001,
      due: "2026-02-04",
      signers: "Service owner + IT controller",
    },
  ),
  check(
    "SSD module",
    "320",
    "175",
    "2025-12-20",
    "2025-12-23",
    "2026-01-22",
    {
      status: "full",
      within: 32000,
      due: "2026-01-24",
      signers: "Service owner + IT controller",
    },
    "signed",
  ),
  check(
    "Portable projector",
    "450",
    "0",
    "2025-12-27",
    "2026-01-03",
    "2026-01-15",
    {
      status: "partial",
      within: 40000,
      due: "2026-01-16",
      signers: "Account owner",
    },
  ),
  check(
    "Presentation remote",
    "230",
    "150",
    "2026-07-14",
    "2026-07-22",
    "2026-08-12",
    {
      status: "late",
      within: 23000,
      due: "2026-08-11",
      signers: "Account owner",
    },
  ),
  check(
    "Express postage",
    "120",
    "40",
    "2025-12-29",
    "2025-12-31",
    "2026-01-25",
    {
      status: "partial",
      within: 10500,
      due: "2026-01-25",
      signers: "Dispatch lead",
    },
  ),
  check(
    "Postal crate",
    "120.01",
    "100",
    "2026-11-30",
    "2026-12-01",
    "2026-12-31",
    {
      status: "partial",
      within: 6500,
      due: "2026-12-31",
      signers: "Dispatch lead + Operations head",
    },
  ),
  check(
    "Visitor vest",
    "330",
    "320",
    "2025-12-30",
    "2026-01-02",
    "2026-01-10",
    {
      status: "partial",
      within: 13000,
      due: "2026-01-27",
      signers: "Site coordinator",
    },
  ),
  check(
    "Visitor goggles",
    "350.01",
    "0",
    "2026-10-01",
    "2026-10-01",
    "2026-10-31",
    {
      status: "full",
      within: 35001,
      due: "2026-10-31",
      signers: "Site coordinator + Operations head",
    },
  ),
  check("Marker set", "270", "160", "2025-12-30", "2026-01-02", "2026-01-29", {
    status: "partial",
    within: 16000,
    due: "2026-02-01",
    signers: "Volunteer lead + Programme owner",
  }),
  check(
    "Personal parcel",
    "15",
    "0",
    "2026-06-01",
    "2026-06-01",
    "2026-06-02",
    { status: "excluded" },
  ),
  check(
    "USB hub",
    "79",
    "0",
    "2026-05-01",
    "2026-05-02",
    "2026-05-02",
    { status: "excluded" },
    "issued",
  ),
  check(
    "Espresso machine",
    "700",
    "0",
    "2026-02-01",
    "2026-02-03",
    "2026-02-10",
    { status: "review" },
  ),
  check("Headset", "100", "0", "2023-12-31", "2024-01-01", "2024-01-02", {
    status: "review",
  }),
];

export function matches(decision: Decision, expected: Expected) {
  if (decision.status !== expected.status) return false;
  if (!("within" in expected)) return true;
  return (
    "within" in decision &&
    decision.within === expected.within &&
    decision.due === expected.due &&
    decision.signers.join(" + ") === expected.signers
  );
}

export function compare(rules: Rules) {
  return checks.map(({ request, expected }) => {
    const policy = assess(rules, request);
    const filing = assess(rules, request, "filing");
    return {
      request,
      expected,
      policy,
      filing,
      pass: matches(policy, expected),
      baseline: matches(filing, expected),
    };
  });
}
