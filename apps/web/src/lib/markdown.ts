interface TextBlock {
  kind: string;
  path: string;
  ordinal: number;
  content: string;
}
interface Source {
  section_path: string;
  ordinal: number;
  content: string;
}

// Splitting a section never changes the paragraph numbering in its source file.
export function locateParagraph<T extends TextBlock>(
  blocks: readonly T[],
  source: Source,
) {
  const parts = /^(\d+\.\d+)(?:~(\d+)(?:~(\d+))?)?$/.exec(source.section_path);
  if (!parts || !source.content) return;
  const [, path, offset, point] = parts;
  const position = Number(offset ?? 0) + source.ordinal;
  const block = blocks.find(
    (b) => b.kind === "text" && b.path === path && b.ordinal === position,
  );
  if (!block) return;
  if (point === undefined) {
    if (block.content !== source.content) return;
    return { block, start: 0, end: block.content.length };
  }
  if (source.ordinal !== 0) return;
  // Python counts code points, JavaScript string offsets count UTF-16 units.
  const start = Array.from(block.content)
    .slice(0, Number(point))
    .join("").length;
  if (!block.content.startsWith(source.content, start)) return;
  return { block, start, end: start + source.content.length };
}
