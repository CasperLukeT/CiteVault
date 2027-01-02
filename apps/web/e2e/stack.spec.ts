import { expect, test } from "@playwright/test";
import { z } from "zod";
import { zCapabilities, zDocument } from "../src/lib/generated/zod.gen";

const stack = process.env.CITEVAULT_TEST_STACK;

if (stack === "browse" || stack === "imports") {
  test("the packaged UI serves local evidence without replay or provider access", async ({
    page,
  }) => {
    const violations: string[] = [];
    const origins = new Set<string>();
    page.on("console", (msg) => {
      if (msg.type() === "error") violations.push(msg.text());
    });
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) origins.add(new URL(r.url()).origin);
    });

    const root = await page.goto("./#workspace");
    expect(root?.headers()["x-frame-options"]).toBe("DENY");
    expect(root?.headers()["x-content-type-options"]).toBe("nosniff");
    expect(root?.headers()["content-security-policy"]).toContain(
      "frame-ancestors 'none'",
    );
    await expect(
      page.locator('meta[http-equiv="Content-Security-Policy"]'),
    ).toHaveAttribute("content", /script-src 'self' 'sha256-/);
    await expect(page.getByText("Amounts verified")).toBeVisible();
    await expect(page.getByText("Local search")).toBeVisible();
    await expect(page.locator('meta[property="og:image"]')).toHaveCount(0);
    const api = page.request;
    const endpoint = "./api/v1/";
    for (const path of [
      "demo/employee.json",
      "demo/manager.json",
      "demo/hr_security.json",
      "watch/",
      "watch/index.html",
      "watch/walkthrough.mp4",
      "watch/walkthrough.webm",
      "watch/cover.webp",
      "watch/share.png",
      "build.json",
      ".env",
    ]) {
      expect((await api.get("./" + path)).status()).toBe(404);
    }
    const route = endpoint + "demo/capabilities";
    const flags = async () =>
      zCapabilities.parse(await (await api.get(route)).json());
    const offline = { live: false, upload: false, upload_embeddings: false };
    expect(await flags()).toEqual(offline);
    const book = await api.get(endpoint + "documents?include_superseded=true");
    const docs = z.array(zDocument).parse(await book.json());
    const control = docs.find(
      (doc) => doc.family === "remote-work" && doc.version === 2,
    );
    if (!control) throw new Error("Missing current policy");
    const file = await api.get(endpoint + "documents/" + control.id + "/file");
    expect(file.headers()["content-type"]).toBe("application/pdf");
    expect(file.headers()["cache-control"]).toContain("no-store");
    expect(file.headers()["access-control-allow-origin"]).toBeUndefined();
    expect(
      (
        await api.get(route, { headers: { "X-Forwarded-For": "203.0.113.1" } })
      ).status(),
    ).toBe(403);
    await page.getByLabel("View as role").selectOption("hr_security");
    await expect(page.getByText("Amounts verified")).toBeVisible();
    expect(await flags()).toEqual({ ...offline, upload: stack === "imports" });
    if (stack === "browse") {
      const denied = await api.post(endpoint + "documents", {
        headers: { "X-CiteVault-Upload": "confirm" },
      });
      expect(denied.status()).toBe(403);
      await expect(
        page.getByRole("button", { name: "Import", exact: true }),
      ).toHaveCount(0);
    }
    const external = await api.post(endpoint + "query/stream?live=true", {
      data: { question: "What is the current monthly remote-work allowance?" },
      headers: { "X-CiteVault-External-Processing": "allow" },
    });
    expect(external.status()).toBe(403);
    expect(external.headers()["content-type"]).toContain(
      "application/problem+json",
    );
    expect([...origins]).toEqual([new URL(page.url()).origin]);
    expect(violations).toEqual([]);
  });
}
