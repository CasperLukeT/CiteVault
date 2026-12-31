import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { randomInt } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";

async function open(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: /^Import/ }).click();
  return page.getByRole("dialog", { name: "Policy imports" });
}

async function shot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath(name + ".png") });
}

const markdown = (body: string) => ({
  name: "policy.md",
  mimeType: "text/markdown",
  buffer: Buffer.from(body),
});

if (process.env.CITEVAULT_TEST_IMPORTS === "1") {
  test("publish two editions locally and honor their audience", async ({
    page,
    isMobile,
  }, info) => {
    test.setTimeout(80000);
    const code = (isMobile ? "HR" : "IT") + "-" + randomInt(100000, 1000000);
    const title = "Equipment returns " + code;
    const provider: string[] = [];
    page.on("request", (request) => {
      if (request.headers()["x-citevault-external-processing"])
        provider.push(request.url());
    });
    await page.goto("./");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const persona = page.getByLabel("Demo persona");
    await persona.selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const dialog = await open(page, isMobile);
    await expect(dialog.getByText("Add to the policy vault")).toBeVisible();
    await shot(page, info, "new-policy");
    const result = await new AxeBuilder({ page })
      .include(".imports-dialog")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect
      .soft(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]))
      .toEqual([]);
    const file = dialog.getByLabel("Policy file");
    const submit = dialog.getByRole("button", { name: "Submit for import" });
    await file.setInputFiles(
      markdown(
        "# Equipment returns\n\n## Loan kit\n\nReturn borrowed monitors by Friday.",
      ),
    );
    await dialog.getByLabel("Policy title").fill(title);
    await dialog.getByLabel("Policy code").fill(code);
    await dialog
      .getByRole("combobox", { name: "Department", exact: true })
      .selectOption("it");
    await dialog.getByLabel("Effective date").fill("2026-03-01");
    const audience = dialog.getByLabel("Who can read it");
    await expect(audience).toHaveValue("");
    await submit.click();
    await expect(audience).toBeFocused();
    await audience.selectOption("manager");
    await submit.click();
    const first = dialog
      .getByRole("listitem")
      .filter({ hasText: title + " v1" });
    await expect(first.getByText("Published")).toBeVisible({ timeout: 20000 });
    await first.getByRole("button", { name: "Open file" }).click();
    await expect(
      page.getByRole("region", { name: "Markdown source" }),
    ).toContainText("Friday");
    if (isMobile) await page.keyboard.press("Escape");
    await open(page, isMobile);
    await dialog.getByRole("button", { name: "New version" }).click();
    await dialog
      .getByLabel("Policy to update")
      .selectOption(code.toLowerCase());
    await expect(dialog.getByText("Managers and HR")).toBeVisible();
    await expect(dialog.getByLabel("Who can read it")).toHaveCount(0);
    await file.setInputFiles(
      markdown(
        "# Equipment returns\n\n## Loan kit\n\nReturn borrowed monitors by Monday.",
      ),
    );
    await dialog.getByLabel("Effective date").fill("2026-04-01");
    await shot(page, info, "new-edition");
    await submit.click();
    const second = dialog
      .getByRole("listitem")
      .filter({ hasText: title + " v2" });
    await expect(second.getByRole("button", { name: "Open file" })).toBeVisible(
      { timeout: 20000 },
    );
    await expect(first.getByText("Superseded")).toBeVisible();
    await shot(page, info, "published");
    await dialog.getByRole("button", { name: "Close imports" }).click();
    await persona.selectOption("manager");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const scope = page.getByLabel("Search scope");
    await scope.selectOption({ label: title + " · v2 (current)" });
    await page
      .getByLabel("Ask about a policy")
      .fill("When should I return borrowed monitors?");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.locator(".answer-body")).toContainText("Monday");
    await expect(page.locator(".answer-body")).not.toContainText("Friday");
    if (isMobile) await page.locator(".citation").first().click();
    await expect(page.getByTestId("text-highlight")).toContainText("Monday");
    await shot(page, info, "indexed");
    if (isMobile) await page.keyboard.press("Escape");
    await persona.selectOption("employee");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.locator("body")).not.toContainText(title);
    await expect(page.getByRole("button", { name: /^Import/ })).toHaveCount(0);
    expect(provider).toEqual([]);
  });
}

if (process.env.CITEVAULT_TEST_IMPORTS === "1") {
  test("recover a failed first edition without making its text accessible", async ({
    page,
    isMobile,
  }, info) => {
    const code = "HR-" + randomInt(100000, 1000000);
    const title = "Travel guide " + code;
    await page.clock.setFixedTime(new Date("2026-04-22T23:45:00Z"));
    await page.goto("./");
    await page.getByLabel("Demo persona").selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const dialog = await open(page, isMobile);
    const file = dialog.getByLabel("Policy file");
    await expect(dialog.getByLabel("Effective date (UTC)")).toHaveValue(
      "2026-04-22",
    );
    await file.setInputFiles(markdown("# Heading with no paragraphs"));
    await dialog.getByLabel("Policy title").fill(title);
    await dialog.getByLabel("Policy code").fill(code);
    await dialog.getByLabel("Who can read it").selectOption("hr_security");
    await dialog.getByRole("button", { name: "Recent imports" }).click();
    await dialog.getByRole("button", { name: "Add file" }).click();
    await expect(dialog.getByLabel("Policy title")).toHaveValue(title);
    await expect(dialog.getByText("policy.md")).toBeVisible();
    const submit = dialog.getByRole("button", { name: "Submit for import" });
    await submit.click();
    const failed = dialog
      .getByRole("listitem")
      .filter({ hasText: title + " v1" });
    await expect(failed.getByText("Needs attention")).toBeVisible();
    await expect(failed.getByRole("button", { name: "Open file" })).toHaveCount(
      0,
    );
    await shot(page, info, "failed-import");
    await failed.getByRole("button", { name: "Add replacement" }).click();
    await expect(dialog.getByText("HR & Security only")).toBeVisible();
    await expect(dialog.getByLabel("Policy to update")).toHaveValue(
      code.toLowerCase(),
    );
    await file.setInputFiles(
      markdown("# Travel guide\n\nTickets must be confirmed by midnight."),
    );
    await submit.click();
    const fixed = dialog
      .getByRole("listitem")
      .filter({ hasText: title + " v2" });
    await fixed.getByRole("button", { name: "Open file" }).click();
    await expect(
      page.getByRole("region", { name: "Markdown source" }),
    ).toContainText("midnight");
    if (isMobile) await page.keyboard.press("Escape");
    await expect(page.getByLabel("Search scope")).not.toContainText(
      title + " · v1",
    );
  });

  test("calculate a fresh allowance change from two uploaded PDFs", async ({
    page,
    isMobile,
  }, info) => {
    test.setTimeout(80000);
    const code = "FI-" + randomInt(100000, 1000000);
    const title = "Benefits " + code;
    await page.goto("./");
    await page.getByLabel("Demo persona").selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const dialog = await open(page, isMobile);
    for (const version of [1, 2]) {
      if (version === 1) {
        await dialog.getByLabel("Policy title").fill(title);
        await dialog.getByLabel("Policy code").fill(code);
        await dialog.getByLabel("Who can read it").selectOption("hr_security");
        await dialog
          .getByRole("combobox", { name: "Department", exact: true })
          .selectOption("finance");
      } else {
        await dialog.getByRole("button", { name: "Add file" }).click();
        await dialog.getByRole("button", { name: "New version" }).click();
        await dialog
          .getByLabel("Policy to update")
          .selectOption(code.toLowerCase());
      }
      await dialog
        .getByLabel("Policy file")
        .setInputFiles("../../data/seed/docs/remote-work-v" + version + ".pdf");
      await dialog
        .getByLabel("Effective date")
        .fill(version === 1 ? "2024-01-01" : "2026-01-01");
      await dialog.getByRole("button", { name: "Submit for import" }).click();
      const entry = dialog
        .getByRole("listitem")
        .filter({ hasText: title + " v" + version });
      await expect(
        entry.getByRole("button", { name: "Open file" }),
      ).toBeVisible({ timeout: 20000 });
    }
    await dialog.getByRole("button", { name: "Close imports" }).click();
    await page
      .getByLabel("Search scope")
      .selectOption({ label: title + " · v1 vs v2" });
    await page
      .getByLabel("Ask about a policy")
      .fill("How did the remote work allowance change?");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(page.locator(".citation").first()).toContainText(title);
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Show citation 2 for version 2" })
      .click();
    await expect(page.getByLabel(title + ", page 2")).toBeVisible();
    await expect(page.getByTestId("highlight")).toBeVisible();
    await expect(page.getByText(/Maximum: USD 300/)).toBeVisible();
    await shot(page, info, "pdf-citation");
    if (isMobile) await page.keyboard.press("Escape");
    await page.getByLabel("Remove v1 evidence").check();
    await expect(page.getByText("Partial evidence")).toBeVisible();
    await expect(page.getByText("$200", { exact: true })).toHaveCount(0);
  });
}
