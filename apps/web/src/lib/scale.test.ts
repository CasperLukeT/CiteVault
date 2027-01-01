import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { comparison, overlap, parseScale, type ScaleRow } from "./scale";
import { indexMethods, readPosition, scalePath } from "./report-navigation";
import { shortcuts, searchShortcuts } from "./quick-find";

const raw = readFileSync("../../data/eval/scale/reader.json", "utf8");
const archive = () => parseScale(JSON.parse(raw));

describe("visible vector neighbors", () => {
  it("uses the nearest 25 visible IDs as the denominator, even for empty scans", () => {
    const data = archive();
    const ref = comparison(data, "employee", "exact").example_ids;
    const short = comparison(data, "employee", "off_40");
    expect(short.short).toBe(120);
    expect(overlap(ref, short.example_ids).missing).toEqual(ref);
    const example = comparison(data, "employee", "strict_40");
    const result = overlap(ref, example.example_ids);
    expect(result.kept).toHaveLength(19);
    expect(result.other).toHaveLength(6);
    expect(result.missing).toHaveLength(6);
    expect(example.matched).toBe(2048);
  });
  const tamper: Record<string, (r: ScaleRow) => void> = {
    filtered: (r) => {
      r.example_scan.filtered = 14000;
    },
    examined: (r) => {
      r.example_scan.passed--;
    },
    operator: (r) => {
      r.example_scan.operation = "Seq Scan";
    },
    hidden: (r) => {
      r.example_ids[0] = r.eligible + 1;
    },
    duplicate: (r) => {
      r.example_ids.push(r.example_ids[0] ?? 0);
    },
    order: (r) => {
      r.p95_ms = r.median_ms / 2;
    },
    role: (r) => {
      r.role = "manager";
    },
    count: (r) => {
      r.matched_by_build.push(0);
    },
    index: (r) => {
      r.indexed = 0;
    },
    denominator: (r) => {
      r.queries--;
    },
    example: (r) => {
      r.example_ids.pop();
    },
    match: (r) => {
      r.matched--;
    },
  };
  it.each(Object.keys(tamper))("rejects altered data · %s", (key) => {
    const data = archive();
    const edit = tamper[key];
    if (!edit) throw new Error("Unspecified edit");
    edit(comparison(data, "employee", "strict_40"));
    expect(() => parseScale(data)).toThrow();
  });
  it("keeps all three studies separate when sharing a method", () => {
    const study = readPosition(null, "#results/lost-laptop");
    const follow = readPosition(study, "#results/transfer/laptop-lock/updated");
    for (const method of indexMethods) {
      const selection = { role: "manager", method } as const;
      const link = "#results/" + scalePath(selection);
      const updated = readPosition(follow, link);
      expect(updated).toMatchObject({
        scale: selection,
        section: "scale",
        sample: "lost-laptop",
        followUp: { id: "laptop-lock", reader: "updated" },
      });
      const back = readPosition(updated, "#results/transfer");
      expect(readPosition(back, "#results/scale")?.scale).toEqual(selection);
    }
    for (const route of [
      "manager/fake",
      "hr/strict_40",
      "employee/exact/x",
      "manager/",
      "__proto__/exact",
    ]) {
      expect(readPosition(null, "#results/scale/" + route)?.section).toBe(
        "cases",
      );
    }
    expect(searchShortcuts(shortcuts([], "employee"), "hnsw")[0]?.to).toEqual({
      kind: "report",
      item: "#results/scale",
    });
  });
});
