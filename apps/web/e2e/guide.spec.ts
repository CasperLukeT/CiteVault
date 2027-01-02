import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import scenarios from "../src/data/scenarios.json" with { type: "json" };

test(
  "walk all question folders, try a missing source and resume after switching roles",
  { tag: "@compat" },
  async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("./#workspace");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    const guide = page.getByRole("complementary", { name: "Question guide" });
    const start = button("Quick guide");
    await expect(start).toBeInViewport();
    await expect(guide).toHaveCount(0);
    await start.click();
    await expect(guide).toContainText("Trace the limit");
    const violations = (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze()
    ).violations;
    expect
      .soft(violations.map((v) => [v.id, v.nodes.map((n) => n.target)]))
      .toEqual([]);
    await button("Next question").click();
    await button("Previous").click();
    for (const [index, example] of scenarios.entries()) {
      await expect(guide).toContainText(`${index + 1} / ${scenarios.length}`);
      await expect(guide).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".answer-tab")).toContainText(example.label);
      await expect(
        page.getByRole("region", { name: "Policy answer" }),
      ).toBeVisible();
      if (example.slug === "lodging") {
        const hide = page.getByLabel("Hide the older policy (v1)");
        await hide.check();
        await expect(guide).toContainText("Only one version");
        await expect(page.getByText("Partial evidence")).toBeVisible();
        await hide.uncheck();
        await expect(page.getByText("Amounts verified")).toBeVisible();
      }
      if (example.slug === "access") {
        await button("Try as HR & Security").click();
        await expect(guide).toContainText("Try a different role");
        await expect(page.getByText("Source linked")).toBeVisible();
        await button("Try as Employee").click();
        await expect(page.getByText("Insufficient evidence")).toBeVisible();
      }
      await button(
        index === scenarios.length - 1 ? "Finish guide" : "Next question",
      ).click();
    }
    await expect(start).toBeFocused();
    await expect(guide).toHaveCount(0);
    await expect(page.locator(".answer-tab")).toContainText("Filing deadlines");
  },
);
