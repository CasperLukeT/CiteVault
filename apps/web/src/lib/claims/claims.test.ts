import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { archive, fullText, passages, type Issue } from "./archive";
import { assess, invalid } from "./assess";
import { buildRules } from "./rules";
import { related } from "./related";
import { compare } from "./checks";
import { readNote } from "./note";
import { crossYear, noteExample } from "./examples";

const books = archive.parse(
  JSON.parse(
    readFileSync(
      new URL(
        "../../../../../data/claims/editions/index.json",
        import.meta.url,
      ),
      "utf8",
    ),
  ),
);
const rules = buildRules(books);

it("uses the indexed PDFs in every budget and both periods, including exclusions", () => {
  expect(books).toHaveLength(24);
  expect(books.reduce((n, b) => n + b.pages, 0)).toBe(228);
  expect(passages(books)).toHaveLength(1368);
  expect(rules.products).toHaveLength(120);
  expect(rules.facts).toHaveLength(120 + 12 + 12 * 12);
  for (const product of rules.products) {
    for (const date of [
      "2024-01-01",
      "2025-12-31",
      "2026-01-01",
      "2027-12-31",
    ]) {
      for (const item of [product.item, ...product.aliases]) {
        const decision = assess(rules, {
          ...crossYear,
          item,
          price: "1",
          used: "0",
          purchase: date,
          invoice: date,
          filing: date,
        });
        expect(decision.status, item).toBe(
          product.covered ? "full" : "excluded",
        );
        if ("group" in decision) {
          expect(decision.group).toBe(product.group);
          expect(new Set(decision.sources.map((s) => s.book.file)).size).toBe(
            7,
          );
          expect(
            decision.sources.every(
              (s) => s.book.from <= date && s.book.until >= date,
            ),
          ).toBe(true);
        }
      }
    }
  }
});

it("checks independent amount, date, approver and refusal labels", () => {
  const results = compare(rules);
  for (const { pass, request, policy, expected } of results) {
    expect(
      pass,
      JSON.stringify([
        request,
        expected,
        "within" in policy
          ? [policy.within, policy.due, policy.signers, policy.status]
          : policy.reason,
      ]),
    ).toBe(true);
  }
  expect(results.filter((row) => row.baseline)).toHaveLength(16);
});

it("recomputes when all file names, vocabulary, quoted numbers and page order change", () => {
  const replacement = JSON.parse(
    JSON.stringify(books)
      .replaceAll("Home office", "Marine research")
      .replaceAll("Monitor qualifies", "Tide sensor qualifies")
      .replaceAll("external display", "buoy sensor")
      .replaceAll("monthly limit is USD 500.", "monthly limit is USD 552.95.")
      .replaceAll(
        "30 calendar days of purchase.",
        "14 calendar days of invoice.",
      )
      .replaceAll(
        "Manager signs up to USD 400.",
        "Captain signs up to USD 425.",
      ),
  ) as Issue[];
  replacement.reverse().forEach((book, i) => {
    book.file = "book-" + i + ".pdf";
    book.articles.reverse();
  });
  const fresh = buildRules(archive.parse(replacement));
  const result = assess(fresh, {
    ...crossYear,
    item: "Buoy SENSOR",
    price: "423.23",
    used: "145.05",
  });
  expect(result).toMatchObject({
    status: "late",
    group: "Marine research",
    within: 40790,
    over: 1533,
    due: "2026-01-17",
    signers: ["Captain"],
  });
  expect(assess(fresh, crossYear).status).toBe("review");
});

it("holds an answer if any necessary source is absent or conflicting", () => {
  const selected = new Set(
    assess(rules, crossYear).sources.map((row) => row.book),
  );
  for (const book of selected) {
    const missing = buildRules(books.filter((b) => b !== book));
    const repeated = buildRules([...books, { ...book, file: "duplicate.pdf" }]);
    for (const pool of [missing, repeated]) {
      const decision = assess(pool, crossYear);
      expect(decision.status).toBe("review");
      expect(decision).not.toHaveProperty("within");
    }
  }
});

it("keeps other passages and examples searchable and out of the arithmetic", () => {
  const search = fullText(books);
  const hits = search("home office monthly limit 2024");
  expect(hits[0]?.paragraph.text).toContain("USD 500");
  expect(search("supplier contribution")[0]?.paragraph.text).toContain(
    "supplier contribution",
  );
  expect(
    search("testing the boundary").some((hit) =>
      hit.paragraph.text.startsWith("Example only."),
    ),
  ).toBe(true);
  expect(search("b3n49ah")).toEqual([]);
  expect(search("", "home.pdf")).toHaveLength(36);
});

it("validates the calendar, order and cent precision before matching rules", () => {
  for (const change of [
    { invoice: "2026-02-29" },
    { invoice: "2025-12-29" },
    { filing: "2026-01-02" },
    { price: "-" },
    { price: "1.189" },
    { price: "0" },
    { used: "" },
    { used: "-10" },
  ]) {
    expect(invalid({ ...crossYear, ...change })).toBeTruthy();
    expect(assess(rules, { ...crossYear, ...change })).not.toHaveProperty(
      "within",
    );
  }
  expect(assess(rules, { ...crossYear, item: "Broken monitor" })).toMatchObject(
    { status: "review" },
  );
});

it("extracts labelled facts for review and leaves missing, repeated and ambiguous values blank", () => {
  expect(
    readNote(
      "I bought a monitor for $420 on Dec 30, 2025. Invoice Jan 3, 2026. Already spent $120. I filed on Jan 27, 2026.",
      rules,
    ),
  ).toEqual(crossYear);
  expect(readNote(noteExample, rules)).toMatchObject({
    item: "Field recorder",
    used: "310",
    invoice: "2026-01-03",
    filing: "2026-01-25",
    price: "495",
  });
  expect(
    readNote(
      "Monitor arm, cost USD 1,016.95, invoice 2026-01-15 or invoice 2026-01-16",
      rules,
    ),
  ).toMatchObject({
    item: "Monitor arm",
    price: "1016.95",
    invoice: "",
    purchase: "",
    used: "",
    filing: "",
  });
  expect(readNote("I bought a monitor and a mouse", rules).item).toBe("");
});

it("follows item aliases into another manual when the question names no budget", () => {
  const match = related(rules, "Who approves a laptop dock?");
  expect(match).toMatchObject({
    product: { item: "USB hub", group: "Home office" },
    kind: "approval",
  });
  expect(match?.clauses.map((f) => f.source.book.code)).toEqual([
    "AP-401",
    "AP-401",
  ]);
  expect(
    related(rules, "When is the deadline for a monitor arm?"),
  ).toMatchObject({ product: { item: "Monitor arm" }, kind: "deadline" });
  expect(related(rules, "What about a gift card?")?.clauses).toHaveLength(0);
  expect(
    related(rules, "Laptop dock and water dispenser hire"),
  ).toBeUndefined();
});

it("ties the signed exception in a note to the item and dates under review", () => {
  const text =
    "Bought a monitor on 2025-12-30 for $420, invoice 2026-01-03, filed 2026-01-27, used $120.";
  expect(readNote(text + " Signed workspace adjustment.", rules).signed).toBe(
    true,
  );
  expect(readNote(text + " Signed location change.", rules).signed).toBe(false);
  expect(
    readNote(text + " Without a signed workspace adjustment.", rules).signed,
  ).toBe(false);
  expect(readNote("A monitor arm and a monitor", rules).item).toBe("");
});
