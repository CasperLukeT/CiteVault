import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test(
  "follow a ranked passage to the file, return and compare editions",
  { tag: "@compat" },
  async ({ page, isMobile }, testInfo) => {
    await page.goto("./#workspace");
    await page.getByRole("button", { name: "How we searched" }).click();
    const dialog = page.getByRole("dialog", { name: "How we searched" });
    const card = dialog.getByRole("region", { name: "Passage details" });
    await expect(card).toContainText("USD 300");
    await expect(card).toContainText("Cited [2]");
    await expect(
      dialog.getByText(/PostgreSQL row security · Employee/),
    ).toContainText(
      process.env.CITEVAULT_TEST_LIVE ? "Local session" : "Recorded search",
    );
    await expect(
      dialog.getByRole("button", { name: "Version 2" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.getByRole("columnheader", { name: "First" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Show all rankings" }).click();
    await expect(
      dialog.getByRole("columnheader", { name: "RRF" }),
    ).toBeVisible();
    await expect(dialog.getByText(/Reciprocal rank fusion/)).toBeVisible();
    await card.getByText("Scores for this passage").click();
    await expect(card.getByText("FTS score")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: testInfo.outputPath("retrieval.png") });
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect
      .soft(
        audit.violations.map((v) => [
          v.id,
          v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary]),
        ]),
      )
      .toEqual([]);
    await dialog.getByRole("button", { name: "Version 1" }).click();
    await expect(card).toContainText("USD 500");
    const kept = dialog.getByRole("button", { name: /^Kept/ });
    await kept.click();
    const sibling = dialog
      .getByRole("button", { name: /Same section/ })
      .first();
    await sibling.click();
    await expect(card).toContainText("Another passage");
    const previous = await card.innerText();
    await card.getByRole("button", { name: "Inspect in PDF" }).click();
    const viewer = page.getByRole("dialog", { name: "Search source" });
    await expect(viewer.getByTestId("highlight")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(
      card.getByRole("button", { name: "Inspect in PDF" }),
    ).toBeFocused();
    await expect(sibling).toHaveAttribute("aria-pressed", "true");
    await expect(kept).toHaveAttribute("aria-pressed", "true");
    expect(await card.innerText()).toBe(previous);
    const dateRule = dialog.getByRole("button", {
      name: /Use the purchase date/,
    });
    await dateRule.click();
    if (isMobile) {
      await expect(card).toBeFocused();
      await expect(card).toBeInViewport();
    }
    await expect(card).toContainText("Use the purchase date");
    await expect(card).toContainText("Another passage");
    await page.screenshot({ path: testInfo.outputPath("retrieval-rule.png") });
    await card.getByRole("button", { name: "Show the section match" }).click();
    await expect(card).toContainText("USD 500");
    const lead = dialog.getByRole("button", {
      name: /Remote-work allowance.*Cited/i,
    });
    await expect(lead).toBeFocused();
    await expect(lead).toBeInViewport();
    await expect(lead).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: /Skipped early/ }).click();
    await expect(
      dialog.getByText("Every match got a second look."),
    ).toBeVisible();
    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 640 });
      await kept.click();
      await expect
        .poll(() =>
          dialog.evaluate((el) =>
            Math.max(
              ...[
                el,
                ...el.querySelectorAll(
                  ".trace-rows,.trace-body,.trace-heading,.score-list",
                ),
              ].map((e) => e.scrollWidth - e.clientWidth),
            ),
          ),
        )
        .toBeLessThanOrEqual(1);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "How we searched" }),
    ).toBeFocused();
    await page.getByLabel("Hide the older policy (v1)").check();
    await page.getByRole("button", { name: "How we searched" }).click();
    await dialog.getByRole("button", { name: "Version 1 · Removed" }).click();
    await expect(dialog.getByText(/deliberately left out/)).toBeVisible();
    await expect(dialog.locator("table")).toHaveCount(0);
  },
);

test("distinguish the reranker cut from final context", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.goto("./#workspace");
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "Current limit" }).click();
  await expect(
    page.getByRole("heading", { name: /current monthly/ }),
  ).toBeVisible();
  await page.getByRole("button", { name: "How we searched" }).click();
  const dialog = page.getByRole("dialog", { name: "How we searched" });
  await dialog.getByRole("button", { name: /^Skipped early/ }).click();
  await expect(dialog.getByRole("row").nth(1)).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("cut.png") });
  await dialog.getByRole("button", { name: "Close retrieval details" }).click();
  await expect(dialog).toHaveCount(0);
});
