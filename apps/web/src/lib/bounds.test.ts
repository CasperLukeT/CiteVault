import { describe, expect, it } from "vitest";
import { highlightRect } from "./bounds";

describe("evidence highlights", () => {
  it("normalizes opposite corners and keeps the same target across zoom levels", () => {
    const expected = { left: "5%", top: "50%", width: "90%", height: "10%" };
    expect(highlightRect([5, 60, 95, 50], 100, 100)).toEqual(expected);
    expect(highlightRect([190, 100, 10, 120], 200, 200)).toEqual(expected);
  });
  it("accounts for swapped axes on a rotated page", () => {
    expect(highlightRect([160, 225, 120, 25], 400, 250)).toEqual({
      left: "30%",
      top: "10%",
      width: "10%",
      height: "80%",
    });
  });
  it.each([
    [1, 2, 3],
    [-1, 20, 80, 40],
    [1, 1, 1, 5],
    [1, 1, 20, NaN],
    [0, 2, 11, 101],
  ])(
    "rejects an invalid or off-page rectangle starting at %d",
    (...coords: number[]) => {
      expect(() => highlightRect(coords, 100, 100)).toThrow();
    },
  );
});
