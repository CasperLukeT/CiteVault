import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const button = (page: Page, name: string | RegExp) =>
  page.getByRole("button", { name });
const link = (page: Page, name: string | RegExp) =>
  page.getByRole("link", { name });
const close = async (page: Page) => page.keyboard.press("Escape");

test(
  "follow a year-end claim to two different editions and remove a required PDF",
  { tag: "@compat" },
  async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("./");
    const proof = button(page, "Show 7 sources");
    await expect(proof).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("status")).toContainText("Only $380 fits");
    await expect(page.getByRole("status")).toContainText("Finance lead");
    await expect(
      page.getByRole("region", { name: "Expense record" }),
    ).toContainText("$40");
    await proof.click();
    await button(page, "$300 edition").click();
    await expect(link(page, /^PDF$/)).toHaveAttribute(
      "href",
      /limits-2026\.pdf#page=10/,
    );
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await close(page);
    const limit = button(page, "How much fits?");
    await limit.click();
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await expect(
      page.getByRole("dialog", { name: "Staff spending limits" }),
    ).toContainText("USD 500.");
    await expect(link(page, /^PDF$/)).toHaveAttribute(
      "href",
      /limits-2024\.pdf#page=10/,
    );
    await button(page, "Next page").click();
    await expect(page.getByTestId("claim-highlight")).toHaveCount(0);
    await button(page, "Cited page").click();
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await close(page);
    await expect(limit).toBeFocused();
    await button(page, "Who needs to sign?").click();
    await expect(link(page, /^PDF$/)).toHaveAttribute(
      "href",
      /approval-2026\.pdf#page=6/,
    );
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await close(page);
    await page.getByText("What if a policy is missing?").click();
    await page
      .getByLabel("Policy to set aside")
      .selectOption("limits-2024.pdf");
    await button(page, "Set aside").click();
    await expect(page.getByRole("status")).toContainText("No spending limit");
    await expect(page.getByText("No amount confirmed")).toBeVisible();
    await button(page, "Restore Staff spending limits").click();
    await page.getByRole("switch").click();
    await expect(page.getByRole("status")).toContainText("$570");
    await expect(page.locator(".cv-sum")).toContainText("$30");
    await proof.click();
    await expect(button(page, "Was it on time?")).toContainText("Feb 4, 2026");
    await close(page);
    await expect(proof).toBeFocused();
    await link(page, "More questions").click();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await link(page, "CiteVault expense desk").click();
    await expect(page.getByRole("switch")).toBeChecked();
    await link(page, "Quick check").click();
    await expect(button(page, "Check the original policy")).toBeVisible();
    await link(page, "Check a full claim").click();
    await expect(page.getByRole("switch")).toBeChecked();
    expect(errors).toEqual([]);
  },
);

test("edit arbitrary inputs, look up aliases and distinguish refusals from missing evidence", async ({
  page,
}) => {
  await page.goto("./");
  const edit = button(page, "Edit claim");
  const submit = button(page, "Check this claim");
  await edit.click();
  await button(page, "Browse 120").click();
  await page.getByLabel("Filter items").fill("slide clicker");
  await button(page, "Presentation remote").click();
  await page.getByLabel("Price (USD)").fill("355.45");
  await page.getByLabel("Already spent (USD)").fill("44.56");
  await page.getByLabel("Filing date").fill("2025-12-01");
  await submit.click();
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "invoice",
  );
  await page.getByLabel("Filing date").fill("2026-01-05");
  await submit.click();
  await expect(page.getByRole("status")).toContainText("$355.44 fits");
  await expect(page.locator(".cv-sum")).toContainText("$0.01");
  await edit.click();
  await page.getByLabel("What did you buy?").fill("game console");
  await submit.click();
  await expect(page.getByRole("status")).toContainText("explicitly excluded");
  await button(page, "Show 1 source").click();
  await expect(page.getByRole("dialog")).toContainText("Gaming console");
  await close(page);
  await edit.click();
  await page.getByLabel("What did you buy?").fill("Moving truck");
  await submit.click();
  await expect(page.getByRole("status")).toContainText("No item listing");
  await expect(page.getByRole("switch")).toHaveCount(0);
  await edit.click();
  await page.getByText("Start from a written question").click();
  await button(page, "Use example").click();
  await button(page, "Fill in the form").click();
  await expect(page.getByLabel("What did you buy?")).toHaveValue(
    "Field recorder",
  );
  await submit.click();
  await expect(page.getByRole("status")).toContainText("Filed late.");
  await page.getByRole("switch").click();
  await expect(page.getByRole("status")).toContainText("Filed on time.");
});

test(
  "inspect a different amount, search a later page and keep an edited claim when opening both studies",
  { tag: "@compat" },
  async ({ page }) => {
    await page.goto("./");
    await link(page, "Full report").click();
    await expect(
      page.getByRole("dialog", { name: "Claim checks" }),
    ).toContainText("16/30");
    await expect(page.getByText("30/30")).toBeVisible();
    await button(page, "See where the results differ").click();
    await expect(page.locator(".cv-case[open] summary")).toContainText(
      "Monitor",
    );
    await link(page, "Earlier search").click();
    await expect(page.getByText("Questions with all the facts")).toBeVisible();
    await button(page, "Back to claims").click();
    await expect(page.locator(".cv-case[open] summary")).toBeInViewport();
    await page.getByLabel("Only differences").check();
    await expect(page.locator(".cv-case")).toHaveCount(14);
    await page
      .locator(".cv-case summary")
      .filter({ hasText: "Taxi fare" })
      .click();
    await button(page, "Open this claim").click();
    await expect(page.getByRole("status")).toContainText("Jan 13, 2026");
    await button(page, "Course").click();
    await expect(page.getByRole("status")).toContainText("$1,250");
    await button(page, "Your claim").click();
    await expect(page.getByRole("status")).toContainText("Jan 13, 2026");
    await link(page, "Full report").click();
    await expect(page.getByLabel("Only differences")).toBeChecked();
    await expect(page.locator(".cv-case[open] summary")).toContainText(
      "Taxi fare",
    );
    await expect(page.locator(".cv-case[open] summary")).toBeInViewport();
    await close(page);
    await link(page, "Search PDFs").click();
    await page.getByLabel("Search all passages").fill("Outreach monthly limit");
    await page
      .getByLabel("Limit search to a PDF")
      .selectOption("limits-2026.pdf");
    await button(page, /USD 375\.$/)
      .first()
      .click();
    await expect(link(page, /^PDF$/)).toHaveAttribute(
      "href",
      /limits-2026\.pdf#page=12/,
    );
    await expect(page.getByTestId("claim-highlight")).toBeInViewport();
    await close(page);
    await expect(page.getByLabel("Search all passages")).toHaveValue(
      "Outreach monthly limit",
    );
    await close(page);
    await expect(page.getByRole("status")).toContainText("Jan 13, 2026");
  },
);

test("keep the result and main actions legible on a short screen", async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize(
    isMobile ? { width: 320, height: 568 } : { width: 1280, height: 720 },
  );
  await page.goto("./");
  await expect(button(page, "Show 7 sources")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const item of [
    link(page, "Full report"),
    button(page, "Show 7 sources"),
    button(page, "Edit claim"),
    page.getByRole("status"),
  ]) {
    await expect(item).toBeInViewport({ ratio: 1 });
  }
  await button(page, "Course").click();
  await expect(page.getByRole("status")).toContainText("$1,250");
  await expect(page.getByText("Within limit", { exact: true })).toBeVisible();
  await button(page, "Edit claim").click();
  await button(page, "Check this claim").click();
  await expect(button(page, "Reset to year-end")).toBeInViewport({ ratio: 1 });
  await button(page, "Reset to year-end").click();
  for (const next of [
    undefined,
    button(page, "Edit claim"),
    button(page, "Show 7 sources"),
    link(page, "Full report"),
    link(page, "Search PDFs"),
  ]) {
    if (next) {
      await next.click();
      await expect(page.getByRole("dialog")).toBeVisible();
    }
    const result = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    ).toEqual([]);
    if (next) await close(page);
  }
});
