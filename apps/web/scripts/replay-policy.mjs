import { createHash } from "node:crypto";
import { copyFile, glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

// GitHub Pages serves static HTML. Hash this build's inline Next.js bootstrap
// bytes individually so the replay never needs a shared nonce or unsafe-eval.
function constrain(html, tour) {
  const scriptHashes = new Set();
  const scripts = [...html.matchAll(/<script\b([^>]*)>(.*?)<\/script>/gis)];
  if (scripts.length !== (html.match(/<script\b/gi) ?? []).length)
    throw new Error("Unrecognized script in generated HTML.");
  for (const [, attributes, body] of scripts) {
    if (/\bsrc\s*=/i.test(attributes)) {
      if (body.trim())
        throw new Error("Unexpected content in external script.");
      continue;
    }
    const normalized = body.replace(/\r\n?/g, "\n");
    const sha = createHash("sha256").update(normalized).digest("base64");
    scriptHashes.add("'sha256-" + sha + "'");
  }
  if (!scriptHashes.size) throw new Error("Missing inline bootstrap scripts.");
  const policy = [
    "default-src 'none'",
    "script-src 'self' " + [...scriptHashes].join(" "),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data: blob:",
    "worker-src 'self'",
    "connect-src 'self'",
    ...(tour ? ["media-src 'self'"] : []),
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join("; ");
  const start = /<head><meta charset="utf-8"\s*\/?>/i;
  if (!start.test(html) || /http-equiv="Content-Security-Policy"/i.test(html))
    throw new Error("Unexpected static export header.");
  return html.replace(
    start,
    '$&<meta name="referrer" content="no-referrer"/><meta http-equiv="Content-Security-Policy" content="' +
      policy +
      '"/>',
  );
}

if (
  process.env.CITEVAULT_REPLAY === "1" ||
  process.env.CITEVAULT_STATIC_WORKSPACE === "1"
) {
  let count = 0;
  for await (const path of glob("out/**/*.html")) {
    const html = await readFile(path, "utf8");
    const tour =
      process.env.CITEVAULT_REPLAY === "1" &&
      path === join("out", "watch", "index.html");
    await writeFile(path, constrain(html, tour));
    count++;
  }
  if (!count) throw new Error("No static pages found.");
  process.stdout.write(
    "Set content security policy on " + count + " exported pages.\n",
  );
}

if (process.env.CITEVAULT_REPLAY === "1") {
  for (const asset of [
    "cover.webp",
    "share.png",
    "claim.png",
    "walkthrough.mp4",
    "walkthrough.webm",
  ]) {
    await copyFile("../../docs/walkthrough/" + asset, "out/watch/" + asset);
  }
}
