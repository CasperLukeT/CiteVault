import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseFollowUp, studyTable } from "./follow-up";
import { bandAt, readUnits } from "./table-intervals";

const report = parseFollowUp(
  JSON.parse(readFileSync("../../data/eval/transfer/reader.json", "utf8")),
);
function fixture(id: string) {
  const copy = structuredClone(report);
  const item = copy.rows.find((row) => row.id === id);
  if (!item?.table) throw new Error("Missing range example");
  const bands = studyTable(item, copy);
  if (!bands) throw new Error("Missing intervals");
  return { copy, item, table: item.table, bands };
}

it("checks each side of the three purchased amount cutoffs in whole cents", () => {
  const { bands } = fixture("small-order");
  for (const [text, who] of [
    ["0.01", "Team lead"],
    ["999.99", "Team lead"],
    ["1,000.00", "Team lead"],
    ["1000.01", "Department head"],
    ["5000", "Department head"],
    ["5,000.01", "Finance director"],
    ["25000.00", "Finance director"],
    ["25000.01", "Board chair"],
    ["999,999,999,999.99", "Board chair"],
  ] as const)
    expect(bandAt(bands, readUnits("purchase", text))?.left).toBe(who);
  for (const wrong of [
    "0",
    "-1",
    "1,0",
    "0125",
    "1.000",
    "2e4",
    "3x",
    "1,000.005",
    "Infinity",
    "",
    "NaN",
    "1.000,00",
  ])
    expect(bandAt(bands, readUnits("purchase", wrong))).toBeUndefined();
});

it("keeps the first year of each leave band in its new range", () => {
  const { bands } = fixture("long-service");
  for (const [text, days] of [
    ["0", 20],
    ["1", 20],
    ["2", 23],
    ["4", 23],
    ["5", 26],
    ["17", 26],
  ] as const)
    expect(bandAt(bands, readUnits("service", text))?.left).toBe(
      days + " working days",
    );
  for (const wrong of ["2.0", "1.5", "02", "-2", "100", "", "0x2"])
    expect(readUnits("service", wrong)).toBeUndefined();
});

it("rejects a changed amount, missing row, incorrect attribution or contradictory condition", () => {
  for (const id of ["long-service", "small-order"]) {
    const { copy, table } = fixture(id);
    table.point.units += 1;
    expect(() => parseFollowUp(copy)).toThrow(/range/);
    const other = fixture(id);
    other.table.rows.splice(1, 1);
    expect(() => parseFollowUp(other.copy)).toThrow(/range|table/);
    const wrong = fixture(id);
    const [key] = wrong.item.updated.cited;
    const next = wrong.table.rows[1];
    if (!next || !key) throw new Error("Missing test rows");
    wrong.item.updated.cited[0] = next;
    expect(() => parseFollowUp(wrong.copy)).toThrow();
    const changed = fixture(id);
    const scope = changed.copy.citations[changed.item.updated.cited[2] ?? ""];
    if (!scope) throw new Error("Missing qualification");
    scope.content += " Exceptions apply.";
    expect(() => parseFollowUp(changed.copy)).toThrow();
    const reports = fixture(id);
    reports.copy.wording_check.totals.complete++;
    expect(() => parseFollowUp(reports.copy)).toThrow(/Aggregate/);
  }
});

it("rejects a matched substring, an extra amount or an incomplete condition", () => {
  for (const bad of ["USD 1,000.01", "USD 1,000,000", "USD 1,000 and $300"]) {
    const { copy, item } = fixture("small-order");
    item.request.question = item.request.question.replace("USD 1,000", bad);
    expect(() => studyTable(item, copy)).toThrow(/range/);
  }
  const years = fixture("long-service");
  years.item.request.question = years.item.request.question.replace(
    "six years",
    "twenty-six years",
  );
  expect(() => studyTable(years.item, years.copy)).toThrow(/range/);
  const edited = fixture("small-order");
  const next = edited.bands[1];
  if (!next) throw new Error("Missing next row");
  next.source.content += " if urgent";
  expect(() => parseFollowUp(edited.copy)).toThrow(/range/);
});

it("rejects a changed adjacent interval even if the answer and all three citations stay intact", () => {
  const { copy, bands } = fixture("small-order");
  const neighbor = bands[1];
  if (!neighbor) throw new Error("Missing next row");
  neighbor.source.content = neighbor.source.content.replace("1,000", "999");
  expect(() => parseFollowUp(copy)).toThrow(/range/);
});
