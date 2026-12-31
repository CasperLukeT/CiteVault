export interface Highlight {
  top: string;
  left: string;
  width: string;
  height: string;
}

export function highlightRect(
  coords: readonly number[],
  width: number,
  height: number,
): Highlight {
  const [x0, y0, x1, y1] = coords;
  if (
    x0 === undefined ||
    x1 === undefined ||
    y0 === undefined ||
    y1 === undefined ||
    width <= 0 ||
    height <= 0 ||
    ![x0, x1, y0, y1, width, height].every(Number.isFinite)
  ) {
    throw new Error("Invalid page rectangle.");
  }
  const left = Math.min(x0, x1);
  const top = Math.min(y0, y1);
  if (
    left < 0 ||
    top < 0 ||
    Math.max(x0, x1) > width ||
    Math.max(y0, y1) > height ||
    x0 === x1 ||
    y0 === y1
  )
    throw new Error("Citation falls outside the page.");
  return {
    left: (100 * left) / width + "%",
    top: (100 * top) / height + "%",
    width: (100 * Math.abs(x1 - x0)) / width + "%",
    height: (100 * Math.abs(y1 - y0)) / height + "%",
  };
}
