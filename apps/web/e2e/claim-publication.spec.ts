import { execFileSync } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve, basename } from "node:path";
import { expect, test } from "@playwright/test";

// Run the real publisher and real PDF reader against a temporary library.
// Only the files served to this page change. No edits to the checkout or API.
test("follow a new item, limit, approver and relocated paragraph through the finished PDFs", async ({
  page,
}, info) => {
  test.skip(
    info.project.name !== "desktop" || !!process.env.CITEVAULT_TEST_LIVE,
    "One publication per static build.",
  );
  const source = resolve("../../data/claims/source");
  const input = info.outputPath("drafts");
  const output = info.outputPath("editions");
  await mkdir(input, { recursive: true });
  const files = (await readdir(source)).filter((f) => f.endsWith(".md")).sort();
  for (const [index, name] of files.entries()) {
    const raw = await readFile(resolve(source, name), "utf8");
    const [header, ...chapters] = raw.split("\n## ");
    // Relocate the entire department and change the vocabulary of every schedule.
    const position = chapters.findIndex((chapter) =>
      chapter.startsWith("Home office /"),
    );
    const moved = position < 0 ? [] : chapters.splice(position, 1);
    const changed = [header, ...chapters, ...moved]
      .join("\n## ")
      .replaceAll("Home office", "Design lab")
      .replaceAll("Monitor qualifies", "Pen tablet qualifies")
      .replaceAll("external display", "digitizer")
      .replaceAll("monthly limit is USD 500.", "monthly limit is USD 317.50.")
      .replaceAll(
        "Manager signs up to USD 400.",
        "Art lead signs up to USD 425.",
      );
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
    { timeout: 20000 },
  );
  await page.route("**/claims/*", (route) =>
    route.fulfill({
      path: resolve(output, basename(new URL(route.request().url()).pathname)),
    }),
  );
  await page.goto("./");
  await expect(page.getByRole("status")).toContainText("No item listing");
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
