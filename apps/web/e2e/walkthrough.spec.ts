import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const cover = (page: Page) => page.getByRole("button", { name: /^Play tour/ });
const chapters = (page: Page) =>
  page.getByRole("region", { name: "Chapters" }).getByRole("button");

async function pauseInScene(page: Page, start: number, end: number) {
  const video = page.locator("video");
  await expect(video).toBeVisible();
  await expect
    .poll(() =>
      video.evaluate((v: HTMLVideoElement, second) => {
        if (v.readyState < 2 || v.paused || v.currentTime <= second + 0.1)
          return false;
        v.pause();
        return true;
      }, start),
    )
    .toBe(true);
  const clip = await video.evaluate((v: HTMLVideoElement) => ({
    duration: v.duration,
    position: v.currentTime,
    aspect: v.videoWidth / v.videoHeight,
  }));
  expect(clip.duration).toBeCloseTo(40, 1);
  expect(clip.position).toBeLessThan(end);
  expect(clip.aspect).toBeCloseTo(16 / 9, 2);
}

if (!process.env.CITEVAULT_TEST_LIVE) {
  test.describe("static content", () => {
    test.use({ javaScriptEnabled: false });

    test("provide distinct link previews without running page scripts", async ({
      page,
    }) => {
      const base = "https://casperluket.github.io/CiteVault/";
      for (const [path, title] of [
        ["", "Which limit"],
        ["watch/", "40 seconds"],
      ] as const) {
        await page.goto("./" + path);
        const tag = (name: string) =>
          page.locator('head meta[property="og:' + name + '"]');
        await expect(tag("url")).toHaveAttribute("content", base + path);
        await expect(tag("title")).toHaveAttribute(
          "content",
          new RegExp(title),
        );
        await expect(tag("description")).toHaveAttribute("content", /\$420/);
        await expect(tag("image")).toHaveAttribute(
          "content",
          base + (path ? "watch/share.png" : "watch/claim.png"),
        );
        await expect(tag("image:alt")).toHaveAttribute(
          "content",
          path ? /\$500.*\$300/ : /\$420.*\$380.*\$40/,
        );
        await expect(
          page.locator('head link[rel="canonical"]'),
        ).toHaveAttribute("href", base + path);
      }
      for (const imageName of ["share", "claim"]) {
        const response = await page.request.get(
          "./watch/" + imageName + ".png",
        );
        expect(response.headers()["content-type"]).toContain("image/png");
        const image = await response.body();
        expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([
          1200, 630,
        ]);
      }
    });

    test("leave the video and transcript accessible without scripts", async ({
      page,
    }) => {
      await page.goto("./watch/");
      await expect(cover(page)).toBeHidden();
      await expect(chapters(page)).toHaveCount(0);
      await expect(page.locator("video[controls]")).toBeInViewport();
      await page.getByText("Read the transcript").click();
      await expect(page.getByText(/Assume no prior spending/)).toBeVisible();
    });
  });

  test(
    "jump to a chapter before loading the film, then replay an earlier scene",
    { tag: "@compat" },
    async ({ page, isMobile }) => {
      await page.goto("./watch/");
      await expect(cover(page)).toBeInViewport();
      await expect(cover(page)).toContainText("$500");
      await expect(cover(page)).toContainText("$300");
      await expect(
        page.getByRole("link", { name: "Try the demo" }),
      ).toBeInViewport();
      await expect(page.getByRole("link", { name: "Report" })).toBeInViewport();
      const scenes = chapters(page);
      await expect(scenes).toHaveCount(6);
      await scenes.last().click();
      await pauseInScene(page, 32, 36);
      await expect(scenes.last()).toHaveAttribute("aria-current", "step");
      if (isMobile)
        await expect(
          page.getByText("Can an employee see the escalation deadline?"),
        ).toBeInViewport();
      await scenes.nth(2).click();
      await pauseInScene(page, 11.75, 19.5);
      await expect(scenes.nth(2)).toHaveAttribute("aria-current", "step");
      await expect(page.locator("video")).toBeInViewport();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
      await page.getByRole("link", { name: "Try the demo" }).click();
      await expect(page.getByText("Amounts verified")).toBeVisible();
    },
  );

  test("play by keyboard and read the complete transcript at phone width", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("./watch/");
    await expect(cover(page)).toBeInViewport();
    await cover(page).press("Enter");
    await pauseInScene(page, 0, 6.75);
    await expect(page.locator("video")).toBeFocused();
    await page.getByText("Read the transcript").press("Space");
    const transcript = page.locator("details li");
    await expect(transcript).toHaveCount(6);
    await expect(transcript.nth(2)).toContainText("$80 available");
    await expect(transcript.nth(2)).toContainText("$120 exceeds");
    await expect(transcript.nth(3)).toContainText("tenth place");
    await expect(transcript.last()).toContainText("six-hour deadline");
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(320);
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      audit.violations.map((v) => [
        v.id,
        v.nodes.map((n) => [n.target, n.failureSummary]),
      ]),
    ).toEqual([]);
    await page.getByRole("link", { name: "Report" }).click();
    await expect(page.getByText("Questions with all the facts")).toBeVisible();
  });

  test("serve a seekable MP4 download", async ({ request }) => {
    const clip = await request.get("./watch/walkthrough.mp4", {
      headers: { Range: "bytes=2064-2219" },
    });
    expect(clip.status()).toBe(206);
    expect(clip.headers()["content-type"]).toContain("video/mp4");
    expect(clip.headers()["content-range"]).toMatch(/^bytes 2064-2219\/\d+$/);
    expect((await clip.body()).byteLength).toBe(156);
  });

  test("use WebM when MP4 is unavailable", async ({ page }) => {
    await page.route("**/watch/walkthrough.mp4", (route) => route.abort());
    await page.goto("./watch/");
    await chapters(page).nth(3).click();
    await pauseInScene(page, 19.5, 27.75);
    expect(
      await page
        .locator("video")
        .evaluate((v: HTMLVideoElement) => v.currentSrc),
    ).toMatch(/walkthrough\.webm$/);
    await expect(page.getByText(/Video unavailable/)).toHaveCount(0);
  });

  test("keep the requested chapter available when neither video can load", async ({
    page,
  }) => {
    await page.route("**/watch/walkthrough.*", (route) => route.abort());
    await page.goto("./watch/");
    const scenes = chapters(page);
    await scenes.last().click();
    await expect(page.getByRole("status")).toContainText("Video unavailable");
    const reader = page.locator("figure");
    await expect(reader).toContainText("six-hour deadline");
    await expect(page.locator("video")).toBeHidden();
    await expect(cover(page)).toBeHidden();
    const titles = await page.locator("details h3").allTextContents();
    expect(titles).toHaveLength(6);
    for (const [index, title] of titles.entries()) {
      await scenes.nth(index).click();
      await expect(scenes.nth(index)).toHaveAttribute("aria-current", "step");
      await expect(reader.getByRole("heading")).toHaveText(title);
      await expect(reader.getByRole("heading")).toBeInViewport();
    }
  });
}
