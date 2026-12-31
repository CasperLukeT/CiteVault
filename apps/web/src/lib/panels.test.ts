import { expect, it } from "vitest";
import { columns } from "./panels";

it("keeps the original proportions until both dividers have room", () => {
  expect(columns(1024, { split: 0.6 })).toBeNull();
  const normal = columns(1440, {});
  expect(normal?.vault.value).toBe(264);
  expect(normal?.answer.value).toBe(611);
  expect(columns(1440, { vault: null, split: null })).toEqual(normal);
});

it("limits the vault and answer widths when a large screen is narrowed", () => {
  for (const viewport of [1100, 1152, 1280, 1366, 1440, 1920, 2560]) {
    for (const vault of [143, 268, 450]) {
      for (const split of [0.2, 0.5, 0.8]) {
        const layout = columns(viewport, { vault, split });
        if (!layout) throw new Error("Missing panel limits");
        expect(layout.vault.value).toBeGreaterThanOrEqual(210);
        expect(layout.vault.value).toBeLessThanOrEqual(360);
        expect(layout.answer.value).toBeGreaterThanOrEqual(430);
        expect(
          viewport - layout.answer.value - layout.vault.value,
        ).toBeGreaterThanOrEqual(360);
      }
    }
  }
});
