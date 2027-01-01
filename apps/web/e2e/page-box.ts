import { expect, type Locator } from "@playwright/test";

// The seed policies use a 560 × 720 point page. Compare the rendered box
// with the paper itself, independent of scrolling and browser pixel density.
export async function expectPageBox(
  mark: Locator,
  expected: [number, number, number, number],
  rotated = false,
) {
  await expect(mark).toBeInViewport();
  const [left, top, right, bottom] = await mark.evaluate((node) => {
    const page = node.parentElement
      ?.querySelector("canvas")
      ?.getBoundingClientRect();
    if (!page?.height || !page.width) throw new Error("Missing rendered page");
    const rect = node.getBoundingClientRect();
    return [
      (rect.left - page.left) / page.width,
      (rect.top - page.top) / page.height,
      (rect.right - page.left) / page.width,
      (rect.bottom - page.top) / page.height,
    ] as const;
  });
  const points = rotated
    ? [top * 560, left * 720, bottom * 560, right * 720]
    : [left * 560, (1 - bottom) * 720, right * 560, (1 - top) * 720];
  for (const [i, coordinate] of points.entries())
    expect(coordinate).toBeCloseTo(expected[i] ?? Infinity, 0);
}
