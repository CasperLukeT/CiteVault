import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { expect, test, type TestInfo, type Page } from "@playwright/test";

// Run the real publisher and real PDF reader against a temporary library.
// Only the files served to this page change. No edits to the checkout or API.
async function publish(
  page: Page,
  info: TestInfo,
  transform: (raw: string, index: number) => string,
  timeout = 20000,
) {
  const source = resolve("../../data/claims/source");
  const input = info.outputPath("drafts");
  const output = info.outputPath("editions");
  await mkdir(input, { recursive: true });
  const files = (await readdir(source)).filter((f) => f.endsWith(".md")).sort();
  for (const [index, name] of files.entries()) {
    const raw = (await readFile(resolve(source, name), "utf8")).replaceAll(
      "\r\n",
      "\n",
    );
    const changed = transform(raw, index);
    await writeFile(resolve(input, "manual-" + index + ".md"), changed);
  }
  execFileSync(
    "uv",
    [
      "run",
      "--frozen",
      "--offline",
      "--directory",
      "../api",
      "python",
      "../../data/claims/publish.py",
      "--build",
      input,
      output,
    ],
    { timeout },
  );
  await page.route("**/claims/*", (route) =>
    route.fulfill({
      path: resolve(output, basename(new URL(route.request().url()).pathname)),
    }),
  );
  await page.goto("./");
  await expect(page.getByRole("status")).toContainText("No item listing");
  return output;
}

test("follow a new item, limit, approver and relocated paragraph through the finished PDFs", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop" || !!process.env.CITEVAULT_TEST_LIVE,
    "One publication per static build.",
  );
  await publish(page, info, (raw) => {
    const [header, ...chapters] = raw.split("\n## ");
    // Relocate the entire department and change the vocabulary of every schedule.
    const position = chapters.findIndex((chapter) =>
      chapter.startsWith("Home office /"),
    );
    const moved = position < 0 ? [] : chapters.splice(position, 1);
    return [header, ...chapters, ...moved]
      .join("\n## ")
      .replaceAll("Home office", "Design lab")
      .replaceAll("Monitor qualifies", "Pen tablet qualifies")
      .replaceAll("external display", "digitizer")
      .replaceAll("monthly limit is USD 500.", "monthly limit is USD 317.50.")
      .replaceAll(
        "Manager signs up to USD 400.",
        "Art lead signs up to USD 425.",
      );
  });
  await page.getByRole("button", { name: "Edit claim" }).click();
  await page.getByLabel("What did you buy?").fill("digitizer");
  await page.getByRole("button", { name: "Check this claim" }).click();
  await expect(page.getByRole("status")).toContainText("Only $197.50 fits");
  await expect(page.getByRole("status")).toContainText("Art lead must sign");
  await expect(
    page.getByRole("region", { name: "Expense record" }),
  ).toContainText("$222.50");
  await page.getByRole("button", { name: "Show 7 sources" }).click();
  await page.getByRole("button", { name: "How much fits?" }).click();
  await expect(
    page.getByRole("link", { name: "PDF", exact: true }),
  ).toHaveAttribute("href", /manual-\d+\.pdf#page=13/);
  await expect(
    page.getByRole("dialog", { name: "Staff spending limits" }),
  ).toContainText("For Design lab, the monthly limit is USD 317.50.");
  await expect(page.getByTestId("claim-highlight")).toBeInViewport();
});

// The audit trail includes conflicting amounts and signers in ordinary prose.
// Only the boxed rule in each article can establish a binding condition.
function auditPage(book: number, page: number) {
  const id = book + "-" + page;
  return `Audit notes / Record ${id}

### Purchase follow-up

> Receipt ${id} was closed with a transfer note.

A supplier quote showed USD ${90 + page} for the scanner. Confirm the shipment reference before ordering another unit.

For Field crew, the monthly limit is USD ${100 + page + book}.

### Inventory handover

> Check the original delivery slip for case ${id}.

Two past invoices for a portable scanner at location ${book} refer to this transfer. These are sample audit notes.

For Field crew, Auditor signs up to USD ${1000 + page}. Above that, Supervisor must also sign.
`;
}

function longManual(raw: string, index: number) {
  const [header, ...chapters] = raw.split("\n## ");
  const notes = Array.from({ length: 73 + index }, (_, i) =>
    auditPage(index + 1, i + 1),
  );
  return [header, ...notes, ...chapters]
    .join("\n## ")
    .replaceAll("Home office", "Field crew")
    .replace("### Monitor\n", "### Portable scanner\n")
    .replace("Monitor qualifies", "Portable scanner qualifies")
    .replace(
      "external display, computer screen, desktop monitor",
      "document wand, site scanner",
    )
    .replace(
      "For Field crew, the monthly limit is USD 500.",
      "For Field crew, the monthly limit is USD 455.36.",
    )
    .replace(
      "For Field crew, Manager signs up to USD 400. Above that, Finance lead must also sign.",
      "For Field crew, Crew lead signs up to USD 350. Above that, CFO must also sign.",
    )
    .replace("For Field crew, file within 30", "For Field crew, file within 26")
    .replace(
      "For Field crew, a signed workspace adjustment adds USD 70 to the limit and 6",
      "For Field crew, a signed field amendment adds USD 97.53 to the limit and 4",
    )
    .replace(
      "For Field crew, attach the signed equipment agreement and an itemized receipt.",
      "For Field crew, attach a mission sheet and the scanner invoice.",
    );
}

if (!process.env.CITEVAULT_TEST_LIVE) {
  test("trace a late scanner claim through seven of 24 manuals with 2,256 pages", async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    const output = await publish(page, info, longManual, 90000);
    const books: { pages: number }[] = JSON.parse(
      await readFile(resolve(output, "index.json"), "utf8"),
    );
    expect(books).toHaveLength(24);
    expect(books.reduce((n, book) => n + book.pages, 0)).toBe(2256);
    const button = (name: string) => page.getByRole("button", { name });
    const status = page.getByRole("status");
    const receipt = page.getByRole("region", { name: "Expense record" });
    await button("Edit claim").click();
    await page.getByLabel("What did you buy?").fill("document wand");
    await button("Check this claim").click();
    await expect(status).toContainText(
      "Filed late. The deadline was Jan 25, 2026",
    );
    await expect(status).toContainText("Crew lead and CFO must sign");
    await expect(receipt).toContainText("$335.36");
    await button("Show 7 sources").click();

    // Expected destinations come from the source layout, independently of the index.
    const trail = [
      ["How much fits?", 12, 95, "the monthly limit is USD 455.36"],
      ["Which dates matter?", 3, 86, "use the purchase date"],
      ["Was it on time?", 7, 89, "file within 26 calendar days"],
      ["Who needs to sign?", 1, 80, "Crew lead signs up to USD 350"],
      ["What do I attach?", 18, 98, "a mission sheet and the scanner invoice"],
      ["Can I get an exception?", 19, 105, "field amendment adds USD 97.53"],
      ["Is the item covered?", 9, 84, "Portable scanner qualifies"],
      ["Who paid for it?", 9, 83, "company-issued items are excluded"],
    ] as const;
    for (const [question, file, number, excerpt] of trail) {
      await button(question).click();
      const link = page.getByRole("link", { name: "PDF", exact: true });
      await expect(link).toHaveAttribute(
        "href",
        new RegExp("manual-" + file + "[.]pdf#page=" + number + "$"),
      );
      await expect(page.locator("dialog.cv-reader")).toContainText(excerpt);
      await expect(page.getByTestId("claim-highlight")).toBeInViewport();
      await page.keyboard.press("Escape");
    }
    await page.keyboard.press("Escape");
    await page.getByRole("switch").click();
    await expect(status).toContainText("The full amount fits.");
    await expect(status).toContainText("Filed on time.");
    await expect(receipt).toContainText("$12.89");
    await button("Show 7 sources").click();
    await expect(button("Was it on time?")).toContainText("Jan 29, 2026");
    await page.keyboard.press("Escape");
    await page.getByRole("switch").click();
    await button("Edit claim").click();
    await page.getByLabel("Filing date").fill("2026-01-25");
    await button("Check this claim").click();
    await expect(status).toContainText("Only $335.36 fits.");
    await expect(receipt).toContainText("$84.64");
  });
}
