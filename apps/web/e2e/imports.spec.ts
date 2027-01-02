import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { zImportStatus } from "../src/lib/generated/zod.gen";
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

async function allowanceFile(version: number, fullSize: boolean) {
  const name = "remote-work-v" + version + ".pdf";
  const path = "../../data/seed/docs/" + name;
  if (!fullSize) return path;
  // Keep the PDF objects and their byte offsets intact. Multipart framing
  // makes the resulting request slightly larger than the 10 MiB file limit.
  const content = await readFile(path);
  const start = content.lastIndexOf("startxref");
  expect(start).toBeGreaterThan(0);
  const padding = Buffer.alloc(
    10 * 1024 * 1024 - content.length,
    " ".repeat(255) + "\n",
  );
  const buffer = Buffer.concat([
    content.subarray(0, start),
    padding,
    content.subarray(start),
  ]);
  return { name, mimeType: "application/pdf", buffer };
}

if (process.env.CITEVAULT_TEST_IMPORTS === "1") {
  test("find the last sentence of a long import and refuse a mixed rule", async ({
    page,
    request,
    isMobile,
  }, info) => {
    test.setTimeout(80000);
    const title = "Fieldwork manual";
    const family = "fieldwork-manual";
    const api = "./api/v1/";
    const hr = await request.post(api + "demo/session", {
      data: { persona: "hr_security" },
    });
    expect(hr.ok()).toBe(true);
    const directory = "../../data/eval/passages/";
    const contents = await readFile(directory + "receipt-last-with.md", "utf8");
    const expected = contents.split("## Instructions").at(-1)?.trim();
    if (!expected) throw new Error("Missing long paragraph");
    const samples = ["receipt-last-with", "deposit-mixed-without"];
    for (const [index, name] of samples.entries()) {
      const response = await request.post(api + "documents", {
        headers: {
          "X-CiteVault-Upload": "confirm",
          "X-CiteVault-Expected-Persona": "hr_security",
        },
        multipart: {
          metadata: JSON.stringify({
            request_id: randomUUID(),
            target:
              index === 0
                ? {
                    mode: "new",
                    family,
                    title,
                    min_role: "employee",
                    department: "engineering",
                    code: "OP-833",
                  }
                : { mode: "edition", family },
            source_type: "markdown",
            effective_from: index === 0 ? "2025-01-01" : "2025-02-01",
          }),
          file: markdown(await readFile(directory + name + ".md", "utf8")),
        },
      });
      expect(response.status()).toBe(202);
      const { document_id } = zImportStatus.parse(await response.json());
      await expect
        .poll(
          async () => {
            const status = await request.get(
              api + "documents/" + document_id + "/status",
            );
            return zImportStatus.parse(await status.json()).state;
          },
          { timeout: 20000 },
        )
        .toBe("succeeded");
    }
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const scope = page.getByLabel("Search scope");
    const input = page.getByLabel("Ask about a policy");
    const search = page.getByRole("button", { name: "Search", exact: true });
    await scope.selectOption({ label: title + " · v1" });
    await input.fill("What is the field recorder rental cap?");
    await search.click();
    const answer = page.getByRole("region", { name: "Policy answer" });
    await expect(answer).toContainText("USD 240 per job");
    await expect(answer).not.toContainText("USD 125");
    const sentence = "The field recorder rental cap is USD 240 per job.";
    await expect(answer.locator("blockquote")).toHaveText(sentence);
    await expect(answer.locator("blockquote")).toBeInViewport({ ratio: 1 });
    await shot(page, info, "long-answer");
    const context = answer.getByText("Check the full paragraph for conditions");
    await context.press("Enter");
    await expect(answer.locator(".verdict")).toHaveText(expected);
    await context.press("Enter");
    if (isMobile) await page.locator(".citation").first().click();
    await expect(page.getByTestId("text-highlight")).toHaveText(expected);
    const line = page.getByTestId("text-highlight").locator("strong");
    await expect(line).toHaveText(sentence);
    await expect(line).toBeInViewport({ ratio: 0.98 });
    if (isMobile) await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "How we searched" }).click();
    const dialog = page.getByRole("dialog", { name: "How we searched" });
    const details = dialog.getByRole("region", { name: "Passage details" });
    if (isMobile)
      await dialog.getByRole("button", { name: /Cited \[1\]/ }).click();
    await expect(details).toContainText("Best match · part 4 of 4");
    await expect(details.locator("mark")).toContainText("USD 240 per job");
    await expect(details.locator(".hit-copy")).not.toContainText(
      "revised checklist",
    );
    await shot(page, info, "long-window");
    const full = details.getByRole("button", { name: "Show full passage" });
    await full.press("Enter");
    await expect(details.locator(".hit-copy")).toHaveText(expected);
    await expect(details.locator("mark")).toContainText("USD 240 per job");
    await details.getByRole("button", { name: "Inspect in Markdown" }).click();
    const viewer = page.getByRole("dialog", { name: "Search source" });
    await expect(viewer.getByTestId("text-highlight")).toHaveText(expected);
    await expect(
      viewer.getByTestId("text-highlight").locator("strong"),
    ).toBeInViewport({ ratio: 0.98 });
    await shot(page, info, "long-source");
    await page.keyboard.press("Escape");
    await expect(
      details.getByRole("button", { name: "Show best match only" }),
    ).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await scope.selectOption({ label: title + " · v2 (current)" });
    await input.fill("What is the deposit for overnight Ember lift hire?");
    await search.click();
    await expect(answer).toContainText("details appear in separate sentences");
    await expect(answer).not.toContainText("USD 30");
    await expect(
      answer.getByRole("button", { name: /Related passage/ }),
    ).toBeVisible();
    await shot(page, info, "mixed-refusal");
    const oversized = "Which policy applies? " + "A1/".repeat(125);
    await input.fill(oversized);
    await search.click();
    await expect(answer).toContainText("Shorter question needed");
    await expect(
      page.getByRole("button", { name: "How we searched" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Edit question" }).click();
    await expect(input).toHaveValue(oversized);
    await expect(input).toBeFocused();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(1);
  });

  test("follow another publisher without replaying a one-off provider choice", async ({
    page,
    request,
    isMobile,
  }) => {
    test.setTimeout(80000);
    const code = "IT-" + randomInt(100000, 1000000);
    const family = code.toLowerCase();
    const name = isMobile ? "Riverton" : "Fairfield";
    const title = name + " loan van " + code;
    const question = "When must I return the " + name + " loan van?";
    const endpoint = "./api/v1/";
    const hr = await request.post(endpoint + "demo/session", {
      data: { persona: "hr_security" },
    });
    expect(hr.ok()).toBe(true);

    async function publish(version: number, day: string) {
      const target =
        version === 1
          ? {
              mode: "new",
              family,
              title,
              min_role: "employee",
              department: "it",
              code,
            }
          : { mode: "edition", family };
      const response = await request.post(endpoint + "documents", {
        headers: {
          "X-CiteVault-Upload": "confirm",
          "X-CiteVault-Expected-Persona": "hr_security",
        },
        multipart: {
          metadata: JSON.stringify({
            target,
            request_id: randomUUID(),
            source_type: "markdown",
            effective_from: "2026-0" + version + "-01",
          }),
          file: markdown(
            "# " +
              title +
              "\n\n## Returns\n\nYou must return the " +
              name +
              " loan van by " +
              day +
              ".",
          ),
        },
      });
      expect(response.status()).toBe(202);
      const { document_id } = zImportStatus.parse(await response.json());
      await expect
        .poll(
          async () => {
            const status = await request.get(
              endpoint + "documents/" + document_id + "/status",
            );
            return zImportStatus.parse(await status.json()).state;
          },
          { timeout: 20000 },
        )
        .toBe("succeeded");
    }

    let external = 0;
    let sessions = 0;
    page.on("request", (r) => {
      if (r.url().endsWith("/demo/session") && r.method() === "POST")
        sessions++;
    });
    await page.route("**/api/v1/demo/capabilities", (route) =>
      route.fulfill({
        json: { live: true, upload: false, upload_embeddings: false },
      }),
    );
    // Keep the search on our local API. Only the browser's choice is under test.
    await page.route(/\/query\/stream\?live=true$/, async (route) => {
      external++;
      const offline = new URL(route.request().url());
      offline.search = "";
      const response = await route.fetch({ url: offline.href });
      await route.fulfill({ response });
    });
    await page.clock.install();
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const scope = page.getByLabel("Search scope");
    await expect(scope).not.toContainText(title);
    const consent = page.getByLabel(/Send this question/);
    await consent.check();
    await scope.selectOption({ label: "Remote Work Policy · v1 vs v2" });
    await expect(consent).not.toBeChecked();
    await scope.selectOption({ label: "All current policies" });

    // v1 appears between inventory load and the user's next search.
    await publish(1, "Monday");
    const input = page.getByLabel("Ask about a policy");
    const search = page.getByRole("button", { name: "Search", exact: true });
    await input.fill(question);
    await search.click();
    const answer = page.locator(".answer-body");
    await expect(answer).toContainText("Monday");
    await expect(scope).toContainText(title + " · v1 (current)");

    await input.fill(question);
    await page.getByLabel(/Send this question/).check();
    await search.click();
    // The test intercepts the opt-in. The server confirms a local-only search.
    await expect.poll(() => external).toBe(1);
    await expect(page.getByText("Local search")).toBeVisible();
    await expect(page.getByText("Live Gemini")).toHaveCount(0);
    await expect(answer).toContainText("Monday");
    await expect(consent).not.toBeChecked();
    await consent.check();
    await publish(2, "Thursday");
    await page.clock.fastForward(61000);
    await expect(scope).toContainText(title + " · v2 (current)");
    await expect(answer).toContainText("The library changed");
    await expect(answer).toContainText("Monday");
    await expect(page.getByLabel(/Send this question/)).not.toBeChecked();
    await input.fill(question);
    await search.click();
    await expect(answer).toContainText("Thursday");
    await expect(answer).not.toContainText("Monday");
    expect(external).toBe(1);
    expect(sessions).toBe(1);
  });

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
    await page.goto("./#workspace");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const persona = page.getByLabel("View as role");
    await persona.selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    const dialog = await open(page, isMobile);
    await expect(dialog.getByText("Add a policy file")).toBeVisible();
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
    await expect(
      page.getByRole("button", { name: isMobile ? "Open menu" : /^Import/ }),
    ).toBeFocused();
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
    await page.goto("./#workspace");
    await page.getByLabel("View as role").selectOption("hr_security");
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
    await page.goto("./#workspace");
    await page.getByLabel("View as role").selectOption("hr_security");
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
        .setInputFiles(
          await allowanceFile(version, !isMobile && version === 2),
        );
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
    await expect(
      page.getByRole("button", { name: "Try a purchase" }),
    ).toHaveCount(0);
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Show citation 2 for version 2" })
      .click();
    await expect(page.getByLabel(title + ", page 2")).toBeVisible();
    await expect(page.getByTestId("highlight")).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Cited passage" })
        .getByText("USD 300", { exact: true }),
    ).toBeVisible();
    await shot(page, info, "pdf-citation");
    if (isMobile) await page.keyboard.press("Escape");
    await page.getByLabel("Hide the older policy (v1)").check();
    await expect(page.getByText("Partial evidence")).toBeVisible();
    await expect(page.getByText("$200", { exact: true })).toHaveCount(0);
    await page.getByLabel("Hide the older policy (v1)").uncheck();
    await expect(page.getByText("$200", { exact: true })).toBeVisible();

    // The editor is composing another v1 vs v2 question while v3 publishes.
    const input = page.getByLabel("Ask about a policy");
    const question =
      "How did the monthly remote-work allowance change from v1 to v2?";
    await input.fill(question);
    await open(page, isMobile);
    await dialog.getByRole("button", { name: "New version" }).click();
    await dialog
      .getByLabel("Policy to update")
      .selectOption(code.toLowerCase());
    await dialog
      .getByLabel("Policy file")
      .setInputFiles(
        markdown(
          "# Benefits\n\n## Home office\n\nThe home office stipend requires a purchase order.",
        ),
      );
    await dialog.getByLabel("Effective date").fill("2026-02-01");
    await dialog.getByRole("button", { name: "Submit for import" }).click();
    const third = dialog
      .getByRole("listitem")
      .filter({ hasText: title + " v3" });
    await expect(third.getByRole("button", { name: "Open file" })).toBeVisible({
      timeout: 20000,
    });
    await dialog.getByRole("button", { name: "Close imports" }).click();
    const later = page.getByRole("combobox", { name: "Later version" });
    await expect(later.locator("option:checked")).toHaveText("v2 · Previous");
    await expect(input).toHaveValue(question);
    const latest = page.getByRole("button", { name: "Open current v3" });
    await expect(latest).toBeVisible();
    await input.press("Enter");
    await expect(
      page.getByText("Both editions have been superseded."),
    ).toBeVisible();
    await expect(page.getByText("$200", { exact: true })).toBeVisible();
    await shot(page, info, "historical-comparison");
    await latest.click();
    await expect(
      page.getByRole("region", { name: "Markdown source" }),
    ).toContainText("purchase order");
    await expect(page.getByText("This answer does not cite v3.")).toBeVisible();
    await page.getByRole("button", { name: "Return to cited v1" }).click();
    await expect(page.getByTestId("highlight")).toBeVisible();
    if (isMobile) await page.keyboard.press("Escape");
    await later.selectOption({ label: "v3 · Current" });
    await expect(later.locator("option:checked")).toHaveText("v3 · Current");
  });
}
