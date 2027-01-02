import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("quick find has a name when the tablet header shows only an icon", async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  const launch = page.getByRole("button", { name: "Quick find", exact: true });
  for (const width of [760, 761, 768, 900, 901]) {
    await page.setViewportSize({ width, height: 1024 });
    await expect(launch).toHaveCount(1);
    await expect(launch).toBeInViewport();
  }
  await page.setViewportSize({ width: 768, height: 1024 });
  await launch.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Quick find" });
  await expect(
    dialog.getByRole("button", { name: "Search by date" }),
  ).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(launch).toBeFocused();
});

test(
  "find the cited PDF with the keyboard and preserve the original question",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const open = page.getByRole("button", { name: /^Quick find/ });
    await open.focus();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Quick find" });
    const input = dialog.getByRole("combobox");
    await expect(input).toBeFocused();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath("quick-find.png") });
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect
      .soft(
        audit.violations.map((v) => [
          v.id,
          v.nodes.slice(0, 2).map((n) => n.failureSummary),
        ]),
      )
      .toEqual([]);

    await input.fill("HR104");
    const choices = dialog.getByRole("option");
    await expect(choices).toHaveCount(2);
    await expect(choices.first()).toHaveAttribute("aria-selected", "true");
    await input.press("ArrowUp");
    await expect(choices.last()).toHaveAttribute("aria-selected", "true");
    await input.press("ArrowDown");
    await expect(choices.first()).toHaveAttribute("aria-selected", "true");
    await input.fill("HR-104 v1");
    await expect(choices).toHaveCount(1);
    await expect(choices).toContainText("Superseded");
    await input.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(
      page
        .getByRole("region", { name: "Cited passage" })
        .getByText("USD 500", { exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId("highlight")).toBeVisible();
    if (isMobile)
      await page.getByRole("button", { name: "Back to answer" }).click();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await open.click();
    await input.fill("zz-nothing-99");
    await input.press("Enter");
    await expect(dialog.getByText("No matches in this view")).toBeVisible();
    await dialog.getByRole("button", { name: "Clear search" }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
  },
);

test("rebuild shortcuts for each role and jump to the answer study", async ({
  page,
}, info) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  const open = page.getByRole("button", { name: /^Quick find/ });
  const dialog = page.getByRole("dialog", { name: "Quick find" });
  const input = dialog.getByRole("combobox");
  const role = page.getByLabel("View as role");
  await open.click();
  await input.fill("SEC217");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await input.fill("Switch to HR");
  await input.press("Enter");
  await expect(role).toHaveValue("hr_security");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await open.click();
  await expect(input).toHaveValue("");
  await input.fill("SEC217");
  await expect(dialog.getByRole("option")).toContainText(
    "Restricted Case Handling",
  );
  await page.screenshot({ path: info.outputPath("quick-role.png") });
  await input.fill("Switch to Employee");
  await input.press("Enter");
  await expect(role).toHaveValue("employee");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.keyboard.press("Meta+k");
  await input.fill("SEC217");
  await expect(dialog).not.toContainText("Restricted Case Handling");
  await expect(dialog.getByText("No matches in this view")).toBeVisible();
  await input.fill("Current limit");
  await dialog.getByRole("option", { name: /Current limit/ }).click();
  await expect(
    page.getByRole("heading", { name: /current monthly remote/ }),
  ).toBeVisible();
  await open.click();
  await input.fill("answer quality");
  await input.press("Enter");
  const report = page.getByRole("dialog", { name: "Evaluation results" });
  await expect(
    report.getByRole("region", { name: "Answer comparison" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/#results\/answers$/);
  await report.getByRole("button", { name: "Back to workspace" }).click();
  await expect(
    page.getByRole("heading", { name: /current monthly remote/ }),
  ).toBeVisible();
});
