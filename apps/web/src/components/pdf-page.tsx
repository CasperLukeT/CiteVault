"use client";

import { GlobalWorkerOptions, getDocument, type RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { highlightRect, type Highlight } from "@/lib/bounds";
import { useQuery } from "@tanstack/react-query";
import {
  basePath,
  fetchSource,
  type Evidence,
  type Policy,
} from "@/lib/policy";

GlobalWorkerOptions.workerSrc = basePath + "/pdfjs/pdf.worker.min.mjs";

type PageState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "ready"; highlight: Highlight | null };

interface PageProps {
  doc: Policy;
  page: number;
  rotation: number;
  match: Pick<Evidence, "source"> | undefined;
}

export default function PdfPage({ doc, page, rotation, match }: PageProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const mark = useRef<HTMLSpanElement>(null);
  const [state, setState] = useState<PageState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const bounds = match?.source.page === page ? match.source.bounds : null;
  const file = useQuery({
    queryKey: ["file", doc.id, doc.file_sha256],
    queryFn: ({ signal }) => fetchSource(doc, signal),
  });
  const bytes = file.data;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !bytes) return;
    let active = true;
    let render: RenderTask | undefined;
    const task = getDocument({
      data: bytes.slice(0),
      useWasm: false,
      stopAtErrors: true,
    });
    async function paint(target: HTMLCanvasElement) {
      const file = await task.promise;
      if (!active) return;
      const pdfPage = await file.getPage(page);
      if (!active) return;
      const angle = (pdfPage.rotate + rotation) % 360;
      const unit = pdfPage.getViewport({ scale: 1, rotation: angle });
      const scale = Math.min(3, 2100 / Math.max(unit.width, unit.height));
      const view = pdfPage.getViewport({ scale, rotation: angle });
      target.width = Math.ceil(view.width);
      target.height = Math.ceil(view.height);
      render = pdfPage.render({ canvas: target, viewport: view });
      await render.promise;
      if (!active) return;
      const highlight = bounds
        ? highlightRect(
            [
              ...view.convertToViewportPoint(bounds[0], bounds[1]),
              ...view.convertToViewportPoint(bounds[2], bounds[3]),
            ],
            view.width,
            view.height,
          )
        : null;
      setState({ kind: "ready", highlight });
    }
    void paint(canvas).catch(() => {
      if (active) setState({ kind: "error" });
    });
    return () => {
      active = false;
      render?.cancel();
      void task.destroy();
    };
  }, [bytes, page, rotation, bounds, attempt]);

  useEffect(() => {
    const marker = mark.current;
    const parent = marker?.closest(".page-scroll");
    if (!marker || !parent) return;
    function reveal(node: HTMLElement, area: Element) {
      const rect = node.getBoundingClientRect();
      const box = area.getBoundingClientRect();
      if (rect.top < box.top || rect.bottom > box.top + area.clientHeight) {
        area.scrollTop +=
          rect.top -
          box.top -
          Math.max(12, (area.clientHeight - rect.height) * 0.45);
      }
      if (rect.left < box.left || rect.right > box.left + area.clientWidth) {
        area.scrollLeft +=
          rect.left -
          box.left -
          Math.max(12, (area.clientWidth - rect.width) / 2);
      }
    }
    // Resizing or zooming changes the marker's display position without repainting the PDF.
    const observer = new ResizeObserver(() => reveal(marker, parent));
    observer.observe(parent);
    observer.observe(marker);
    reveal(marker, parent);
    return () => observer.disconnect();
  }, [state]);

  return (
    <div className="pdf-frame">
      <canvas
        ref={ref}
        aria-label={doc.title + ", page " + page}
        hidden={state.kind !== "ready"}
      />
      {state.kind === "ready" && state.highlight && (
        <span
          ref={mark}
          className="pdf-highlight"
          data-testid="highlight"
          style={state.highlight}
        />
      )}
      {state.kind === "loading" && !file.isError && (
        <div className="paper-notice" role="status">
          Opening page {page}…
        </div>
      )}
      {(state.kind === "error" || file.isError) && (
        <div className="paper-notice" role="alert">
          <p>We couldn’t display this page.</p>
          <button
            onClick={() => {
              setState({ kind: "loading" });
              if (file.isError) void file.refetch();
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
    </div>
  );
}
