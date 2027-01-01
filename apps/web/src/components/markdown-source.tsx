"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { fetchSource } from "@/lib/policy";
import { locateParagraph } from "@/lib/markdown";
import type { Selection } from "./inspector";

interface Block {
  kind: "title" | "section" | "heading" | "text";
  content: string;
  path: string;
  ordinal: number;
}

// Only plain headings and paragraphs are rendered. Treat all embedded HTML,
// Markdown links and image syntax as inert text, even inside comments.
export function readBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let major = 0;
  let minor = 0;
  let ordinal = 0;
  let lines: string[] = [];
  const path = () => major + "." + minor;
  function flush() {
    if (lines.length) {
      blocks.push({
        kind: "text",
        content: lines.join("\n"),
        path: path(),
        ordinal: ordinal++,
      });
      lines = [];
    }
  }
  for (const line of text.split(/\r\n?|\n/)) {
    const parts = /^(#{1,3})[ \t]+(.+?)\s*$/.exec(line);
    if (parts?.[1] && parts[2]) {
      flush();
      const depth = parts[1].length;
      if (depth === 3) minor++;
      else if (depth === 2 || blocks.some((block) => block.kind === "text")) {
        major++;
        minor = 0;
      }
      ordinal = 0;
      blocks.push({
        kind: depth === 1 ? "title" : depth === 2 ? "section" : "heading",
        content: parts[2].trim(),
        path: path(),
        ordinal: -1,
      });
    } else if (line.trim()) lines.push(line.trim());
    else flush();
  }
  flush();
  return blocks;
}

export function MarkdownSource({ doc, match }: Selection) {
  const marker = useRef<HTMLElement>(null);
  const file = useQuery({
    queryKey: ["file", doc.id, doc.file_sha256],
    queryFn: ({ signal }) => fetchSource(doc, signal),
    select: (bytes) =>
      readBlocks(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
  });
  const selected =
    match && file.data ? locateParagraph(file.data, match.source) : undefined;

  useEffect(() => {
    const element = marker.current?.querySelector("strong") ?? marker.current;
    const container = element?.closest(".page-scroll");
    if (!element || !container) return;
    const rect = element.getBoundingClientRect();
    const frame = container.getBoundingClientRect();
    if (rect.top < frame.top || rect.bottom > frame.bottom) {
      container.scrollTop += rect.top - frame.top - frame.height * 0.4;
    }
  }, [selected?.block, selected?.start, match?.excerpt]);

  if (file.isError || (file.data && match && !selected))
    return (
      <div className="paper-notice" role="alert">
        <p>We couldn’t verify the selected text.</p>
        <button onClick={() => void file.refetch()}>Try again</button>
      </div>
    );
  if (!file.data)
    return (
      <div className="paper-notice" role="status">
        Opening policy…
      </div>
    );
  return (
    <div className="markdown-paper">
      {file.data.map((block, index) => {
        const key = block.path + "/" + index;
        switch (block.kind) {
          case "title":
            return <h2 key={key}>{block.content}</h2>;
          case "section":
            return <h3 key={key}>{block.content}</h3>;
          case "heading":
            return <h4 key={key}>{block.content}</h4>;
          case "text":
            return (
              <p key={key}>
                {block === selected?.block ? (
                  <>
                    {block.content.slice(0, selected.start)}
                    <mark
                      ref={marker}
                      data-testid="text-highlight"
                      className={match?.excerpt ? "with-excerpt" : undefined}
                    >
                      {match?.excerpt ? (
                        <SentenceInContext
                          text={block.content.slice(
                            selected.start,
                            selected.end,
                          )}
                          excerpt={match.excerpt}
                        />
                      ) : (
                        block.content.slice(selected.start, selected.end)
                      )}
                    </mark>
                    {block.content.slice(selected.end)}
                  </>
                ) : (
                  block.content
                )}
              </p>
            );
        }
      })}
    </div>
  );
}

function SentenceInContext({
  text,
  excerpt,
}: {
  text: string;
  excerpt: string;
}) {
  const start = text.indexOf(excerpt);
  if (start < 0 || start !== text.lastIndexOf(excerpt)) return text;
  return (
    <>
      {text.slice(0, start)}
      <strong>{excerpt}</strong>
      {text.slice(start + excerpt.length)}
    </>
  );
}
