import { describe, it, expect } from "vitest";
import { locateParagraph } from "./markdown";

describe("Markdown source anchors", () => {
  const text = "😄 First. Return on Friday. Return on Friday.";
  const target = { kind: "text", content: text, ordinal: 7, path: "1.2" };
  const blocks = [
    { ...target, ordinal: 0 },
    { ...target, kind: "heading" },
    target,
  ];
  it("finds the original paragraph after a context split", () => {
    expect(
      locateParagraph(blocks, {
        section_path: "1.2~6",
        ordinal: 1,
        content: text,
      })?.block,
    ).toBe(target);
  });
  it("finds the second copy of a sentence even after an astral character", () => {
    const quote = "Return on Friday.";
    const position = text.lastIndexOf(quote);
    const offset = Array.from(text.slice(0, position)).length;
    const match = locateParagraph(blocks, {
      section_path: "1.2~7~" + offset,
      ordinal: 0,
      content: quote,
    });
    expect(match?.start).toBe(position);
    expect(match?.end).toBe(text.length);
  });
  it("does not mark a changed or mislocated sentence", () => {
    for (const path of ["1.2", "1.2~1", "1.2~7~2", "1.2~7ABC", "1.3~7~1"]) {
      expect(
        locateParagraph(blocks, {
          section_path: path,
          ordinal: 0,
          content: "Return on Friday.",
        }),
      ).toBeUndefined();
    }
  });
});
