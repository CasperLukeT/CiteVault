import { describe, it, expect } from "vitest";
import { fileKind, UploadError } from "./imports";

describe("local file choice", () => {
  it("accepts supported document extensions up to their limits", () => {
    expect(fileKind({ name: "Guide.PDF", size: 10 * 1024 * 1024 })).toBe("pdf");
    expect(fileKind({ name: "Policy.md", size: 1024 * 1024 })).toBe("markdown");
    expect(fileKind({ name: "Policy.markdown", size: 100 })).toBe("markdown");
  });
  it("rejects empty, unsupported and oversized files", () => {
    for (const [name, size] of [
      ["x.md", 0],
      ["y.pdf", 10 * 1024 * 1024 + 1],
      ["x.MD", 1024 * 1024 + 1],
      ["x.pdf.doc", 1],
      ["x", 4],
    ] as const) {
      expect(() => fileKind({ name, size })).toThrow(UploadError);
    }
  });
});
