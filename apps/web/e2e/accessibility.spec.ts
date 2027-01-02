import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function checkView(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const violations = report.violations.map(({ id, nodes }) => ({
    id,
    elements: nodes.map(({ target, failureSummary }) => [
      target,
      failureSummary,
    ]),
  }));
  expect.soft(violations).toEqual([]);
}

test("check the answer, expanded source and partial state with axe", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  if (!isMobile) await expect(page.getByTestId("highlight")).toBeVisible();
  await checkView(page);
  await page.getByRole("button", { name: "Try a purchase" }).click();
  await expect(page.getByText("$120 over the cap")).toBeVisible();
  await checkView(page);
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", {
      name: isMobile ? "Show citation 2 for version 2" : "Expand document",
    })
    .click();
  await expect(
    page
      .getByRole("dialog", { name: "Document viewer" })
      .getByTestId("highlight"),
  ).toBeVisible();
  await checkView(page);
  await page.keyboard.press("Escape");
  await page.getByLabel("Hide the older policy (v1)").check();
  await expect(page.getByText("Partial evidence")).toBeVisible();
  await checkView(page);
});
