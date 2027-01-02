import { copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = dirname(require.resolve("pdfjs-dist/package.json"));
const out = resolve("public/pdfjs");
await mkdir(out, { recursive: true });
await copyFile(
  resolve(root, "build/pdf.worker.min.mjs"),
  resolve(out, "pdf.worker.min.mjs"),
);
await copyFile(resolve(root, "LICENSE"), resolve(out, "LICENSE.txt"));
await copyFile(
  resolve("../../data/eval/study.json"),
  resolve("public/study.json"),
);
await copyFile(
  resolve("../../data/eval/transfer/reader.json"),
  resolve("public/follow-up.json"),
);
await copyFile(
  resolve("../../data/eval/scale/reader.json"),
  resolve("public/scale.json"),
);

const editions = resolve("../../data/claims/editions");
const library = resolve("public/claims");
await mkdir(library, { recursive: true });
const index = resolve(editions, "index.json");
for (const { file } of JSON.parse(await readFile(index, "utf8"))) {
  if (!/^[a-z0-9-]+\.pdf$/.test(file)) throw new Error("Invalid PDF path");
  await copyFile(resolve(editions, file), resolve(library, file));
}
await copyFile(index, resolve(library, "index.json"));
