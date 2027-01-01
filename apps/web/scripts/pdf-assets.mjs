import { copyFile, mkdir } from "node:fs/promises";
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
