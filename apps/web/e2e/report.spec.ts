import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function accessible(page: Page) {
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect
    .soft(
      report.violations.map((v) => [
        v.id,
        v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary]),
      ]),
    )
    .toEqual([]);
}

test("open results, inspect a missed policy and return to the same citation", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.goto("./");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.getByLabel("Remove v1 evidence").check();
  await expect(page.getByText("Partial evidence")).toBeVisible();
  await page.getByRole("link", { name: "Results" }).click();
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await expect(
    report.getByText("Questions with complete evidence"),
  ).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: testInfo.outputPath("results.png") });
  await accessible(page);
  await report.getByRole("button", { name: "Inspect the laptop case" }).click();
  await expect(
    report.getByRole("heading", { name: /Someone took my work laptop/ }),
  ).toBeVisible();
  await expect(
    report
      .getByRole("region", { name: "Left method" })
      .getByText("Incomplete", { exact: true }),
  ).toBeVisible();
  await expect(
    report
      .getByRole("region", { name: "Right method" })
      .getByText("Complete", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("laptop.png") });
  if (!process.env.CITEVAULT_TEST_LIVE) {
    await report
      .getByRole("button", {
        name: /Device Security v1.*Lost or stolen equipment/,
      })
      .click();
    await expect(page.getByTestId("highlight").last()).toBeVisible();
    await expect(
      page
        .getByRole("dialog", { name: "Benchmark source" })
        .getByText(/Security Hotline/),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("dialog", { name: "Benchmark source" }),
    ).toHaveCount(0);
  }
  await report.getByRole("button", { name: "Phone ticket" }).click();
  await expect(
    report
      .getByRole("region", { name: "Left method" })
      .getByText("Complete", { exact: true }),
  ).toBeVisible();
  await expect(
    report
      .getByRole("region", { name: "Right method" })
      .getByText("Incomplete", { exact: true }),
  ).toBeVisible();
  const full = report.getByRole("checkbox", { name: "Include full sections" });
  await full.check();
  await expect(
    report
      .getByRole("region", { name: "Right method" })
      .getByText("Complete", { exact: true }),
  ).toBeVisible();
  await report.getByLabel("Find a case").fill("phone");
  await report.getByRole("button", { name: "All methods" }).click();
  await report.getByRole("button", { name: "Case explorer" }).click();
  await expect(full).toBeChecked();
  await expect(report.getByLabel("Find a case")).toHaveValue("phone");
  await report.getByRole("button", { name: "Back to workspace" }).click();
  await expect(report).toHaveCount(0);
  await expect(page.getByText("Partial evidence")).toBeVisible();
  if (!isMobile) await expect(page.getByTestId("highlight")).toBeVisible();
  await page.getByRole("link", { name: "Results" }).click();
  await expect(full).toBeChecked();
  await expect(report.getByLabel("Find a case")).toHaveValue("phone");
  await expect(page).toHaveURL(/#results\/phone-ticket$/);
});

test("compare method scores and reranking cost from a direct link", async ({
  page,
}, testInfo) => {
  await page.goto("./#results/jury-duty");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await expect(
    report.getByRole("heading", { name: /How much paid time/ }),
  ).toBeVisible();
  await expect(report.getByText("Evidence in context · 1/2")).toHaveCount(2);
  await report.getByRole("button", { name: "All methods" }).click();
  await expect(
    report.getByRole("row", { name: /^Keyword 29\/30/ }),
  ).toBeVisible();
  await report
    .getByRole("checkbox", { name: "Include full sections" })
    .uncheck();
  await expect(
    report.getByRole("row", { name: /^Keyword 20\/30/ }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("methods.png") });
  await report.getByRole("button", { name: "Candidate budget" }).click();
  await expect(report.getByRole("row", { name: /Full union/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("timing.png") });
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
  await expect(page.getByText("Amounts verified")).toBeVisible();
});
