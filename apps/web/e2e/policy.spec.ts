import { expect, test, type Page } from "@playwright/test";

async function openQuestion(page: Page, mobile: boolean, name: string) {
  if (mobile) await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name, exact: true }).click();
}

test(
  "trace the changed limit to both editions and remove one source",
  { tag: "@compat" },
  async ({ page, isMobile }, testInfo) => {
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") failures.push(message.text());
    });
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
    await expect(page.getByText("40%", { exact: true })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const mark = page.getByTestId("highlight");
    if (!isMobile) await expect(mark).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("comparison.png") });
    const first = page.getByRole("button", {
      name: "Show citation 1 for version 1",
    });
    await first.click();
    await expect(mark).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Cited passage" })
        .getByText("USD 500", { exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Remote Work Policy, page 2")).toBeVisible();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Rotate page" }).click();
    await expect(mark).toBeVisible();
    const box = await mark.boundingBox();
    expect(box?.height).toBeGreaterThan(box?.width ?? 0);
    await page.screenshot({ path: testInfo.outputPath("rotated.png") });
    if (isMobile)
      await page.getByRole("button", { name: "Back to answer" }).click();
    await page
      .getByRole("button", { name: "Show citation 2 for version 2" })
      .click();
    await expect(
      page
        .getByRole("region", { name: "Cited passage" })
        .getByText("USD 300", { exact: true }),
    ).toBeVisible();
    await expect(mark).toBeVisible();
    if (isMobile)
      await page.getByRole("button", { name: "Back to answer" }).click();
    await page.getByLabel("Hide the older policy (v1)").check();
    await expect(
      page.getByText("Partial evidence", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("40%", { exact: true })).toHaveCount(0);
    await expect(page.getByText("$200", { exact: true })).toHaveCount(0);
    await page.getByLabel("Hide the older policy (v1)").uncheck();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    expect(failures).toEqual([]);
  },
);

test("clears the answer and viewer on a persona change", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await openQuestion(page, isMobile, "Restricted case");
  await expect(page.getByText("Insufficient evidence")).toBeVisible();
  const picker = page.getByLabel("View as role");
  await picker.selectOption("hr_security");
  await expect(
    page
      .getByRole("region", { name: "Policy answer" })
      .getByText("Juniper desk", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/6 hours/).first()).toBeVisible();
  await picker.selectOption("employee");
  await expect(page.getByText("Insufficient evidence")).toBeVisible();
  await expect(page.getByText(/Juniper desk/)).toHaveCount(0);
  await expect(page.getByText(/Restricted Case Handling/)).toHaveCount(0);
  await expect(page.locator("canvas")).toHaveCount(0);
  await openQuestion(page, isMobile, "Missing policy");
  await expect(
    page.getByRole("heading", { name: /study leave/ }),
  ).toBeVisible();
  await expect(page.getByText("Insufficient evidence")).toBeVisible();
});

test(
  "follow the first citation and return with the keyboard",
  { tag: "@compat" },
  async ({ page, isMobile }) => {
    await page.goto("./#workspace");
    const first = page.getByRole("button", {
      name: "Show citation 1 for version 1",
    });
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("highlight")).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Cited passage" })
        .getByText("USD 500", { exact: true }),
    ).toBeVisible();
    if (isMobile) {
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await expect(first).toBeFocused();
  },
);

test("a mismatched source file cannot be highlighted", async ({
  page,
  isMobile,
}) => {
  const file = /\/(?:demo\/[^/]+\.pdf|documents\/[^/]+\/file)$/;
  await page.route(file, (route) =>
    route.fulfill({
      contentType: "application/pdf",
      body: "another edition",
    }),
  );
  await page.goto("./#workspace");
  if (isMobile)
    await page
      .getByRole("button", { name: "Show citation 2 for version 2" })
      .click();
  await expect(page.getByText("We couldn’t display this page.")).toBeVisible();
  await expect(page.getByTestId("highlight")).toHaveCount(0);
  await page.unroute(file);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("highlight")).toBeVisible();
});

test("the library keeps old editions available only on request", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  if (isMobile) await page.getByRole("button", { name: "Open menu" }).click();
  const history = page.getByRole("checkbox", { name: "Show past files" });
  const previous = page.getByRole("button", {
    name: /Remote Work Policy v1.*Superseded/,
  });
  await expect(previous).toBeVisible();
  await history.uncheck();
  await expect(previous).toHaveCount(0);
  await history.check();
  await previous.click();
  await expect(page.getByLabel("Remote Work Policy, page 1")).toBeVisible();
  await expect(page.getByTestId("highlight")).toHaveCount(0);
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByLabel("Remote Work Policy, page 2")).toBeVisible();
});

test("can return to the exact cited page after browsing", async ({
  page,
  isMobile,
}) => {
  await page.goto("./#workspace");
  await openQuestion(page, isMobile, "Current limit");
  await page
    .getByRole("button", { name: "Show citation 1 for version 2" })
    .click();
  await expect(page.getByTestId("highlight")).toBeVisible();
  await page.getByRole("button", { name: "Previous page" }).click();
  await expect(page.getByTestId("highlight")).toHaveCount(0);
  await page.getByRole("button", { name: "Return to page 2" }).click();
  await expect(page.getByTestId("highlight")).toBeVisible();
});

test("no horizontal overflow on small screens", async ({ page, isMobile }) => {
  await page.setViewportSize(
    isMobile ? { width: 320, height: 640 } : { width: 1152, height: 720 },
  );
  await page.goto("./#workspace");
  await expect(page.getByText("Amounts verified")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of isMobile
    ? [320, 340, 360, 371, 390]
    : [1152, 1280, 1440]) {
    await page.setViewportSize({ width, height: isMobile ? 640 : 720 });
    const excess = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          "html, .masthead, article, .figures, .answer-body, .question-header",
        ),
      ].map((e) => ({
        name: e.className || e.tagName,
        pixels: e.scrollWidth - e.clientWidth,
      })),
    );
    for (const { name, pixels } of excess)
      expect(pixels, name + " at " + width + "px").toBeLessThanOrEqual(1);
  }

  if (isMobile) return;
  // A wide viewport can still have a narrow answer column after dragging.
  await page.setViewportSize({ width: 1920, height: 720 });
  const divider = page.getByRole("separator", { name: "Resize answer" });
  await expect
    .poll(async () => Number(await divider.getAttribute("aria-valuenow")))
    .toBeGreaterThan(720);
  await divider.press("Home");
  await expect(divider).toHaveAttribute("aria-valuenow", "430");
  for (const key of ["Shift+ArrowRight", "Shift+ArrowRight", "ArrowRight"])
    await divider.press(key);
  await expect(divider).toHaveAttribute("aria-valuenow", "538");
  const row = page.locator(".figures");
  expect(
    await row.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1);
  const price = await row.locator(".dollars").first().boundingBox();
  const delta = await row.locator(".change").boundingBox();
  if (!price || !delta) throw new Error("Missing price or change");
  expect(delta.y).toBeLessThan(price.y + price.height);
  expect(delta.y + delta.height).toBeGreaterThan(price.y);
});

if (process.env.CITEVAULT_TEST_LIVE) {
  test("a related passage stays out of the answer and the question is editable", async ({
    page,
    isMobile,
  }, info) => {
    await page.goto("./#workspace");
    const input = page.getByRole("textbox", { name: "Ask about a policy" });
    const answer = page.getByRole("region", { name: "Policy answer" });
    const query =
      "After how many minutes of inactivity does a company phone lock?";
    await input.fill(query);
    await input.press("Enter");
    await expect(answer).toContainText("Insufficient evidence");
    await expect(answer).toContainText("No wording match for “phone”");
    await expect(answer).not.toContainText("5 minutes");
    await expect(answer.locator(".citation")).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Cited passage" }),
    ).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("related.png") });
    const related = answer.getByRole("button", {
      name: "Related passage · Screen lock",
    });
    await related.press("Enter");
    await expect(
      page.getByRole("region", { name: "Related passage" }),
    ).toContainText("Company laptops lock");
    await expect(page.getByTestId("highlight")).toBeVisible();
    await page.screenshot({ path: info.outputPath("related-source.png") });
    if (isMobile)
      await page.getByRole("button", { name: "Back to answer" }).click();

    await page.getByRole("button", { name: "Check the answer" }).click();
    const checks = page.getByRole("dialog", { name: "Check the answer" });
    await expect(checks).toContainText(
      "Some terms did not match the selected passage. Check “phone”.",
    );
    await expect(checks).toContainText("No AI draft");
    await page.keyboard.press("Escape");
    const edit = page.getByRole("button", { name: "Edit question" });
    await edit.press("Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(query);
    await expect
      .poll(() =>
        input.evaluate((field: HTMLInputElement) =>
          field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0),
        ),
      )
      .toBe("phone");
    await page.keyboard.insertText("laptop");
    await expect(input).toHaveValue(query.replace("phone", "laptop"));
    await input.press("Enter");
    await expect(answer).toContainText("5 minutes");
    await expect(answer).toContainText("Source linked");
    await expect(answer.locator(".citation")).toHaveCount(1);
    await expect(related).toHaveCount(0);
    await expect(edit).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Related passage" }),
    ).toHaveCount(0);
  });

  test("correct a conflicting edition without retyping the question", async ({
    page,
  }, info) => {
    await page.goto("./#workspace");
    const input = page.getByRole("textbox", { name: "Ask about a policy" });
    const picker = page.getByRole("combobox", { name: "Search scope" });
    const answer = page.getByRole("region", { name: "Policy answer" });
    const reuse = page.getByRole("button", { name: "Reuse question" });
    const correct = async (
      question: string,
      edition: string,
      result: string,
    ) => {
      await input.fill(question);
      await input.press("Enter");
      await expect(answer).toContainText("Check the selected editions");
      await expect(answer).toContainText("Search scope");
      await expect(answer.getByRole("button")).toHaveCount(0);
      await expect(answer).not.toContainText(/policy owner|USD/);
      await expect(reuse).toBeInViewport();
      if (edition.endsWith("v1")) {
        await expect(
          page.getByRole("button", { name: "How we searched" }),
        ).toHaveCount(0);
        await expect(
          page.getByText("Search scope", { exact: true }),
        ).toBeInViewport();
        await page.screenshot({
          path: info.outputPath("edition-conflict.png"),
        });
        await input.fill("Another question");
        await expect(reuse).toHaveCount(0);
        await input.clear();
      }
      await reuse.click();
      await expect(picker).toBeFocused();
      await expect(input).toHaveValue(question);
      await picker.selectOption({ label: edition });
      await input.press("Enter");
      await expect(answer).toContainText(result);
      await expect(answer).toContainText("Amounts verified");
      await expect(reuse).toHaveCount(0);
    };
    await correct(
      "What was the previous monthly remote-work allowance?",
      "Remote Work Policy · v1",
      "USD 500",
    );
    await correct(
      "What is the current monthly remote-work allowance?",
      "Remote Work Policy · v2 (current)",
      "USD 300",
    );
    await correct(
      "How did the remote work allowance change?",
      "Remote Work Policy · v1 vs v2",
      "40%",
    );
  });

  test("search the current library, a named edition and a comparison", async ({
    page,
    isMobile,
  }) => {
    await page.goto("./#workspace");
    const input = page.getByRole("textbox", { name: "Ask about a policy" });
    const selector = page.getByRole("combobox", { name: "Search scope" });
    const lookup = async (q: string) => {
      await input.fill(q);
      await input.press("Enter");
    };
    await lookup("How much is the ergonomic equipment limit?");
    await expect(
      page.getByText("$750", { exact: false }).first(),
    ).toBeVisible();
    await lookup("What is the remote work allowance under v1?");
    await expect(page.getByText(/outside the selected scope/)).toBeVisible();
    await selector.selectOption({ label: "Remote Work Policy · v1" });
    await lookup("What is the remote work allowance under v1?");
    await expect(
      page.getByRole("button", { name: "Show citation 1 for version 1" }),
    ).toBeVisible();
    await expect(page.getByText(/USD 500/).first()).toBeVisible();
    await expect(
      page.getByText("This edition has been superseded."),
    ).toBeVisible();
    await page.getByRole("button", { name: "Open current v2" }).click();
    await expect(page.getByText("This answer does not cite v2.")).toBeVisible();
    await expect(page.getByTestId("highlight")).toHaveCount(0);
    await page.getByRole("button", { name: "Return to cited v1" }).click();
    await expect(page.getByTestId("highlight")).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");
    await selector.selectOption({ label: "Remote Work Policy · v1 vs v2" });
    await lookup(
      "How did the monthly remote-work allowance change from v1 to v2?",
    );
    await expect(page.getByText("40%", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open current v2" }),
    ).toHaveCount(0);
  });

  test("a second tab changing the cookie cannot silently escalate a query", async ({
    page,
    context,
    isMobile,
  }) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const second = await context.newPage();
    await second.goto("./#workspace");
    await expect(second.getByText("Amounts verified")).toBeVisible();
    await second.getByLabel("View as role").selectOption("hr_security");
    await expect(second.getByText("Amounts verified")).toBeVisible();
    await openQuestion(page, isMobile, "Restricted case");
    await expect(
      page.getByText("Your demo session changed or expired."),
    ).toBeVisible();
    await expect(page.getByText(/Juniper desk/)).toHaveCount(0);
    await page.getByRole("button", { name: "Reload library" }).click();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await openQuestion(page, isMobile, "Restricted case");
    await expect(page.getByText("Insufficient evidence")).toBeVisible();
  });
}

test(
  "follow each cited edition from the viewer without transferring page coordinates",
  { tag: "@compat" },
  async ({ page, isMobile }, info) => {
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 568 });
      await page
        .getByRole("button", { name: "Show citation 2 for version 2" })
        .click();
    }
    const viewer = page.getByRole("region", { name: "Source viewer" });
    const picker = viewer.getByRole("combobox", { name: "Policy version" });
    const row = viewer.getByRole("region", { name: "Cited passage" });
    const labels = row.getByRole("term");
    const values = row.getByRole("definition");
    const mark = page.getByTestId("highlight");
    const source = viewer.getByRole("link", { name: "Open original PDF" });
    const current = await source.getAttribute("href");
    await expect(picker.locator("option")).toHaveCount(2);
    await expect(picker.locator("option:checked")).toContainText(
      "v2 · Current",
    );
    await picker.focus();
    await picker.press("ArrowDown");
    await expect(picker).toBeFocused();
    await expect(picker.locator("option:checked")).toContainText(
      "v1 · Superseded",
    );
    await expect(mark).toBeInViewport();
    await expect(labels).toHaveText(["Expense category", "Maximum", "Period"]);
    await expect(values).toHaveText([
      "Remote-work allowance",
      "USD 500",
      "Per month",
    ]);
    expect(await source.getAttribute("href")).not.toBe(current);
    await page.screenshot({ path: info.outputPath("viewer-history.png") });
    if (!isMobile)
      await viewer.getByRole("button", { name: "Expand document" }).click();
    await picker.selectOption({ index: 0 });
    await expect(values).toHaveText([
      "Remote-work allowance",
      "USD 300",
      "Per month",
    ]);
    await expect(mark).toBeInViewport();
    await expect(source).toHaveAttribute("href", current ?? "");
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", {
        name: isMobile ? "Show citation 2 for version 2" : "Expand document",
      }),
    ).toBeFocused();
    await openQuestion(page, isMobile, "Current limit");
    await page
      .getByRole("button", { name: "Show citation 1 for version 2" })
      .click();
    await expect(mark).toBeInViewport();
    await picker.selectOption({ index: 1 });
    await expect(
      viewer.getByText("This answer does not cite v1."),
    ).toBeVisible();
    await expect(page.getByLabel("Remote Work Policy, page 1")).toBeVisible();
    await expect(mark).toHaveCount(0);
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByLabel("Remote Work Policy, page 2")).toBeVisible();
    await expect(mark).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("uncited-version.png") });
    await viewer.getByRole("button", { name: "Return to cited v2" }).click();
    await expect(mark).toBeInViewport();
    await expect(values).toHaveText([
      "Remote-work allowance",
      "USD 300",
      "Per month",
    ]);
  },
);

if (!process.env.CITEVAULT_TEST_LIVE) {
  test("reject a replay when a displayed delta contradicts its two valid rows", async ({
    page,
  }) => {
    const snapshot = "**/demo/employee.json";
    await page.route(snapshot, async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      const original = await response.text();
      const altered = original.replace(
        /"change"\s*:\s*"-200"/g,
        '"change":"-201"',
      );
      expect(altered).not.toBe(original);
      await route.fulfill({ response, body: altered });
    });
    const received = page.waitForResponse(snapshot);
    await page.goto("./#workspace");
    const compromised = await received;
    expect(await compromised.text()).toContain('"change":"-201"');
    const retry = page
      .getByRole("alert")
      .getByRole("button", { name: "Try again" });
    await expect(retry).toBeVisible();
    await expect(
      page.getByText("The recorded answers failed their evidence checks."),
    ).toBeVisible();
    await expect(page.getByText("Amounts verified")).toHaveCount(0);
    await expect(page.getByText("$201", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("highlight")).toHaveCount(0);
    await page.unroute(snapshot);
    await retry.click();
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
  });
}
