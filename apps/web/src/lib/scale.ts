import { z } from "zod";
import { zPersona } from "./generated/zod.gen";
import { basePath, type Persona } from "./policy";
import { indexMethods, type ScalePosition } from "./report-navigation";

export const cohorts = zPersona.options;
export type SearchMethod = ScalePosition["method"];
const share = { employee: 1, manager: 10, hr_security: 100 } satisfies Record<
  Persona,
  number
>;
const count = z.int().nonnegative();
const row = z.object({
  role: zPersona,
  method: z.enum(indexMethods),
  eligible: z.int().positive(),
  indexed: count,
  matched: count,
  matched_by_build: z.array(count).nonempty(),
  returned: count,
  queries: z.int().positive(),
  short: count,
  perfect: count,
  median_ms: z.number().positive(),
  p95_ms: z.number().positive(),
  example_ids: z.array(z.int().positive()),
  example_indexed: z.boolean(),
  example_scan: z.object({
    operation: z.enum(["Seq Scan", "Index Scan"]),
    passed: count,
    filtered: count,
    execution_us: count,
    buffer_hits: count,
    buffer_reads: count,
  }),
});
const schema = z.object({
  run_id: z.string().regex(/^[0-9a-f]{64}$/),
  postgres: z.string().min(1),
  pgvector: z.string().min(1),
  platform: z.string().min(1),
  k: z.literal(25),
  queries: z.int().positive(),
  builds: z.int().positive(),
  population: z.int().positive(),
  rows: z.array(row).length(cohorts.length * indexMethods.length),
});

export type ScaleRow = z.output<typeof row>;
export type ScaleStudyData = z.output<typeof schema>;

export function comparison(
  data: ScaleStudyData,
  role: Persona,
  method: SearchMethod,
) {
  const match = data.rows.find((r) => r.role === role && r.method === method);
  if (!match) throw new Error("Missing role and method.");
  return match;
}

export function parseScale(raw: unknown) {
  const data = schema.parse(raw);
  const runs = data.queries * data.builds;
  const perBuild = data.k * data.queries;
  const total = data.k * runs;
  for (const role of cohorts) {
    for (const method of indexMethods) {
      const r = comparison(data, role, method);
      const exact = method === "exact";
      const example = r.example_ids;
      const scan = r.example_scan;
      const examined = scan.passed + scan.filtered;
      if (
        (scan.operation === "Seq Scan") !== exact ||
        scan.passed > r.eligible ||
        scan.filtered > data.population - r.eligible ||
        scan.passed < example.length ||
        (exact && examined !== data.population) ||
        (!exact &&
          method !== "relaxed_160_pool_100" &&
          scan.passed !== example.length)
      )
        throw new Error("Inconsistent vector scan plan.");
      if (
        r.eligible * 100 !== data.population * share[role] ||
        r.eligible < data.k ||
        r.queries !== runs ||
        r.indexed !== (exact ? 0 : runs) ||
        r.example_indexed === exact ||
        r.median_ms > r.p95_ms ||
        r.short + r.perfect > runs ||
        r.returned > total - r.short ||
        r.returned < (runs - r.short) * data.k ||
        r.matched > r.returned ||
        r.matched < r.perfect * data.k ||
        r.matched > total - (runs - r.perfect) ||
        (exact && r.matched !== total) ||
        r.matched_by_build.length !== data.builds ||
        r.matched_by_build.some((n) => n > perBuild) ||
        r.matched_by_build.reduce((n, next) => n + next, 0) !== r.matched ||
        new Set(example).size !== example.length ||
        example.some((id) => id > r.eligible) ||
        example.length > data.k ||
        (r.short === 0 && example.length !== data.k)
      )
        throw new Error("Inconsistent scale results.");
    }
  }
  return data;
}

export function overlap(reference: number[], returned: number[]) {
  const kept = reference.filter((id) => returned.includes(id));
  return {
    kept,
    missing: reference.filter((id) => !kept.includes(id)),
    other: returned.filter((id) => !reference.includes(id)),
  };
}

export async function fetchScale(signal: AbortSignal) {
  const response = await fetch(basePath + "/scale.json", { signal });
  if (!response.ok) throw new Error("Missing scale results.");
  return parseScale(await response.json());
}
