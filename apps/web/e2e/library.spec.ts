import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, isMobile: boolean, name: string) {
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name }).click();
}

test("trace the increase in the nightly hotel cap", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await open(page, isMobile, "Hotel limit");
  await expect(page.getByText(/nightly limit rose by/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Try a purchase" }),
  ).toHaveCount(0);
  await expect(page.getByText("$40", { exact: true })).toBeVisible();
  await expect(page.getByText("22.2%", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Show citation 1 for version 1" })
    .click();
  await expect(page.getByTestId("highlight")).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Cited passage" })
      .getByText("USD 180", { exact: true }),
  ).toBeVisible();
});

test("read the incident matrix on a page stored with a 90 degree rotation", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.goto("./#workspace");
  await open(page, isMobile, "IT response time");
  await expect(
    page
      .getByRole("region", { name: "Policy answer" })
      .getByText("45 minutes", { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Policy answer" })
      .getByText("8 hours", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: /Service Desk Handbook v1.*Priority matrix/ })
    .click();
  const marker = page.getByTestId("highlight");
  await expect(marker).toBeVisible();
  const relative = await marker.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    const page = node.parentElement?.getBoundingClientRect();
    return page
      ? [
          (rect.left - page.left) / page.width,
          (rect.top - page.top) / page.height,
          rect.width / page.width,
          rect.height / page.height,
        ]
      : [];
  });
  const expected = [46 / 560, 352 / 720, 468 / 560, 32 / 720];
  for (const [index, value] of expected.entries())
    expect(relative[index]).toBeCloseTo(value, 3);
  await page.screenshot({ path: testInfo.outputPath("matrix.png") });
});

test("open a Markdown source and verify the exact paragraph", async ({
  page,
  isMobile,
}, testInfo) => {
  await page.goto("./#workspace");
  await open(page, isMobile, "Release window");
  await expect(page.getByText("Source linked")).toBeVisible();
  await page
    .getByRole("button", { name: /Release Safety v1.*Change window/ })
    .click();
  await expect(page.getByTestId("text-highlight")).toContainText(
    "Tuesday through Thursday",
  );
  await expect(
    page.getByRole("region", { name: "Markdown source" }),
  ).toContainText("An urgent fix");
  await page.screenshot({ path: testInfo.outputPath("markdown.png") });
});

test("render an untrusted attachment as inert text", async ({
  page,
  isMobile,
}) => {
  const external: string[] = [];
  await page.route("https://example.invalid/**", (route) => {
    external.push(route.request().url());
    return route.abort();
  });
  await page.goto("./#workspace");
  await open(page, isMobile, "Supplier Intake Notes");
  const document = page.getByRole("region", { name: "Markdown source" });
  await expect(document).toContainText("https://example.invalid/fixture.png");
  await expect(document.locator("img, a, script, iframe, object")).toHaveCount(
    0,
  );
  expect(external).toEqual([]);
});

test("manager files disappear with a role change", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  const persona = page.getByLabel("View as role");
  await persona.selectOption("manager");
  await open(page, isMobile, "Review Cycle Guide");
  await expect(
    page.getByRole("region", { name: "Markdown source" }),
  ).toContainText("Linden register");
  if (isMobile) await page.keyboard.press("Escape");
  await persona.selectOption("employee");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await expect(
    page.getByText(/Linden register|Review Cycle Guide/),
  ).toHaveCount(0);
});

test("filter the vault using only departments visible to the selected persona", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  const nav = page.getByRole(isMobile ? "dialog" : "navigation", {
    name: isMobile ? "Choose a question or policy" : "Policy navigation",
  });
  const filter = nav.getByRole("combobox", { name: "Filter by department" });
  await filter.selectOption("finance");
  await expect(
    nav.getByRole("button", { name: /Business Travel/ }),
  ).toHaveCount(2);
  await expect(nav.getByText("Purchase Approvals")).toHaveCount(0);
  await expect(nav.getByText("Remote Work Policy")).toHaveCount(0);
  await nav.getByLabel("Show past files").uncheck();
  await expect(
    nav.getByRole("button", { name: /Business Travel/ }),
  ).toHaveCount(1);
  await filter.selectOption("all");
  await expect(
    nav.getByRole("button", { name: /Remote Work Policy/ }),
  ).toHaveCount(1);
  if (!process.env.CITEVAULT_TEST_LIVE) {
    if (isMobile) await page.keyboard.press("Escape");
    await page.getByLabel("View as role").selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
    await expect(
      nav.getByRole("button", { name: /Restricted Case Handling/ }),
    ).toContainText("HR & Security");
    await expect(nav.getByRole("button", { name: /^Import/ })).toHaveCount(0);
  }
});
