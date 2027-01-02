import {
  GlobalWorkerOptions,
  getDocument,
  type PDFPageProxy,
} from "pdfjs-dist";
import { basePath } from "@/lib/policy";

GlobalWorkerOptions.workerSrc = basePath + "/pdfjs/pdf.worker.min.mjs";

import type { Line, LocalPassage } from "./passage";

export type LocalResult = {
  ready: LocalPassage[];
  warnings: string[];
  read: number;
  pages: number;
  empty: number;
};

const bounds = {
  files: 50,
  bytes: 64 * 1024 * 1024,
  pages: 1000,
  characters: 8_000_000,
  blocks: 65_000,
};

function clamp(value: number) {
  return Math.max(0, Math.min(value, 100));
}

// Use viewport coordinates so rotated pages reference the same region as the canvas.
// Read each page once. Keep only the file handle, text and percentage bounds.
async function blocksOf(page: PDFPageProxy) {
  const view = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const lines: Line[] = [];
  let previousTop = 0,
    previousEnd = 0;
  for (const item of content.items) {
    if (!("str" in item)) continue;
    const value = item.str.trim();
    if (!value) continue;
    const [a, b, c, d, x, y] = item.transform as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const scale = Math.hypot(a, b) || 1;
    const origin = view.convertToViewportPoint(x, y);
    const corner = view.convertToViewportPoint(
      x + c + (a * item.width) / scale,
      y + d + (b * item.width) / scale,
    );
    const x0 = origin[0] ?? 0,
      x1 = corner[0] ?? 0,
      y0 = origin[1] ?? 0,
      y1 = corner[1] ?? 0;
    const left = clamp((Math.min(x0, x1) * 100) / view.width);
    const right = clamp((Math.max(x0, x1) * 100) / view.width);
    const top = clamp((Math.min(y0, y1) * 100) / view.height);
    const bottom = clamp((Math.max(y0, y1) * 100) / view.height);
    if (![top, bottom, left, right].every(Number.isFinite)) continue;
    const last = lines.at(-1);
    const height = Math.max(0.65, bottom - top);
    const gap = top - previousTop;
    if (
      last &&
      Math.abs(gap) < height * 0.38 &&
      left >= previousEnd - 1.6 &&
      left - previousEnd < 5.5 &&
      last.text.length + value.length < 520
    ) {
      const separator =
        Math.abs(gap) < height * 0.35 &&
        Math.abs(left - previousEnd) < 0.09 &&
        !/\s$/.test(last.text)
          ? ""
          : " ";
      last.text += separator + value;
      last.left = Math.min(last.left, left);
      last.right = Math.max(last.right, right);
      last.top = Math.min(last.top, top);
      last.bottom = Math.max(last.bottom, bottom);
    } else {
      lines.push({ text: value, top, bottom, left, right });
    }
    previousTop = top;
    previousEnd = right;
  }
  const blocks: { lines: Line[]; text: string }[] = [];
  for (const line of lines) {
    const block = blocks.at(-1);
    const previous = block?.lines.at(-1);
    if (
      block &&
      previous &&
      block.lines.length < 6 &&
      block.text.length + line.text.length < 450 &&
      line.top >= previous.top &&
      line.top - previous.top <= 1.7 * Math.max(0.65, line.bottom - line.top)
    ) {
      block.text += " " + line.text;
      block.lines.push(line);
    } else blocks.push({ lines: [line], text: line.text });
  }
  return blocks;
}

export async function readFiles(
  files: File[],
  signal: AbortSignal,
  progress: (value: string) => void,
): Promise<LocalResult> {
  if (
    files.length > bounds.files ||
    files.reduce((n, f) => n + f.size, 0) > bounds.bytes
  )
    throw new Error("Choose up to 50 PDFs totalling 64 MB or less.");
  const output: LocalResult = {
    ready: [],
    warnings: [],
    read: 0,
    pages: 0,
    empty: 0,
  };
  let characters = 0,
    scanned = 0;
  for (const [i, file] of files.entries()) {
    signal.throwIfAborted();
    if (!/\.pdf$/i.test(file.name)) {
      output.warnings.push(file.name + " is not a PDF.");
      continue;
    }
    progress("Opening file " + (i + 1) + " of " + files.length + "…");
    const data = await file.arrayBuffer();
    signal.throwIfAborted();
    const task = getDocument({
      data,
      useWasm: false,
      stopAtErrors: true,
      disableFontFace: true,
    });
    const stop = () => {
      void task.destroy();
    };
    signal.addEventListener("abort", stop, { once: true });
    const parts: LocalPassage[] = [];
    try {
      const pdf = await task.promise;
      if (pdf.numPages + scanned > bounds.pages) {
        output.warnings.push(file.name + " would exceed the 1,000-page limit.");
        continue;
      }
      let empty = 0;
      for (let page = 1; page <= pdf.numPages; page++) {
        signal.throwIfAborted();
        progress(
          "File " +
            (i + 1) +
            " of " +
            files.length +
            " · page " +
            page +
            " of " +
            pdf.numPages,
        );
        const sheet = await pdf.getPage(page);
        const blocks = await blocksOf(sheet);
        sheet.cleanup();
        scanned++;
        if (!blocks.length) empty++;
        for (const block of blocks) {
          characters += block.text.length;
          if (
            characters > bounds.characters ||
            output.ready.length + parts.length >= bounds.blocks
          ) {
            output.warnings.push(
              "The text limit was reached. Only the files already completed are searchable. Try a smaller set.",
            );
            return output;
          }
          parts.push({
            ...block,
            page,
            pages: pdf.numPages,
            file,
            id: String(i),
          });
        }
      }
      if (!parts.length) {
        output.warnings.push("No selectable text in " + file.name + ".");
        continue;
      }
      output.empty += empty;
      output.pages += pdf.numPages;
      output.read++;
      output.ready.push(...parts);
    } catch {
      signal.throwIfAborted();
      output.warnings.push(
        "Could not read " + file.name + ". Check for damage or a password.",
      );
    } finally {
      signal.removeEventListener("abort", stop);
      if (!signal.aborted) await task.destroy();
    }
  }
  return output;
}
