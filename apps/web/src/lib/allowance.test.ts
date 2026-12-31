import { describe, expect, it } from "vitest";
import {
  addCalendarDays,
  checkPurchase,
  localDay,
  precedingDay,
  usd,
  type Purchase,
} from "./allowance";

const editions = {
  previous: { effective: "2024-01-01", limit: 50000n },
  current: { effective: "2026-01-01", limit: 30000n },
};

function check(input: Partial<Purchase> = {}) {
  return checkPurchase(
    editions,
    { date: "2026-01-01", price: "420", used: "0", ...input },
    "2026-07-14",
  );
}

describe("an allowance on the purchase date", () => {
  it("uses the current limit starting on the effective day", () => {
    expect(check({ date: "2025-12-31" })).toMatchObject({
      balance: {
        edition: "previous",
        within: 42000n,
        excess: 0n,
        remaining: 8000n,
      },
    });
    expect(check()).toMatchObject({
      balance: {
        edition: "current",
        within: 30000n,
        excess: 12000n,
        remaining: 0n,
      },
    });
    expect(check({ date: "2024-01-01" })).toHaveProperty(
      "balance.edition",
      "previous",
    );
    expect(check({ date: "2026-07-14" })).toHaveProperty(
      "balance.edition",
      "current",
    );
  });
  it("keeps local calendar days separate from timestamp arithmetic", () => {
    expect(addCalendarDays("2025-12-31", 30)).toBe("2026-01-30");
    expect(addCalendarDays("2026-01-01", 45)).toBe("2026-02-15");
    expect(addCalendarDays("2024-01-30", 30)).toBe("2024-02-29");
    expect(addCalendarDays("2026-03-15", 30)).toBe("2026-04-14");
    expect(localDay(new Date(2026, 0, 1, 0, 1))).toEqual("2026-01-01");
    expect(precedingDay("2026-01-01")).toEqual("2025-12-31");
    expect(precedingDay("2024-03-01")).toEqual("2024-02-29");
    for (const date of [
      "",
      "01-01-2026",
      "2024-02-30",
      "2025-02-29",
      "2023-12-31",
      "2026-07-15",
    ])
      expect(check({ date })).toMatchObject({ field: "date" });
  });
  it("allocates each cent to the purchase or the excess exactly once", () => {
    for (const price of [
      "0.01",
      "99.99",
      "100",
      "100,01",
      "300",
      "999999999.99",
    ]) {
      for (const used of ["0", "7.05", "200", "299,99", "300"]) {
        const outcome = check({ price, used });
        if (!("balance" in outcome)) throw new Error(outcome.error);
        const b = outcome.balance;
        expect(b.within + b.excess).toEqual(b.price);
        expect(b.within + b.remaining + b.used).toEqual(editions.current.limit);
        expect(b.remaining * b.excess).toEqual(0n);
        expect(
          [b.available, b.within, b.excess, b.remaining].every((v) => v >= 0n),
        ).toBe(true);
      }
    }
    expect(check({ price: "0,10", used: "299.90" })).toMatchObject({
      balance: { within: 10n, excess: 0n, remaining: 0n },
    });
    expect(check({ price: "100.01", used: "200" })).toHaveProperty(
      "balance.excess",
      1n,
    );
    expect(usd(1n)).toEqual("$0.01");
    expect(usd(10000010n)).toEqual("$100,000.10");
  });
  it("never rounds invalid amounts into a result or carries a negative balance", () => {
    for (const price of [
      "-1",
      "0",
      "  ",
      "0.00",
      "1e2",
      "1,000",
      "1.234",
      "1 000",
      "1234567890",
      "1,0.2",
      "NaN",
    ])
      expect(check({ price })).toMatchObject({ field: "price" });
    for (const used of ["-0.01", "300.01", "$15", "", "7.891"])
      expect(check({ used })).toMatchObject({ field: "used" });
  });
});
