import { useEffect, useRef, useState } from "react";
import { GlobalWorkerOptions, getDocument, type RenderTask } from "pdfjs-dist";
import { basePath } from "@/lib/policy";
import type { Source } from "@/lib/claims/archive";
import type { Selection } from "@/lib/claims/passage";
GlobalWorkerOptions.workerSrc = basePath + "/pdfjs/pdf.worker.min.mjs";

type Props = { source: Source | Selection; page: number; zoom: boolean };
export default function PageView({ source, page, zoom }: Props) {
  const local = "file" in source;
  const title = local ? source.file.name : source.book.title;
  const cited = local ? source.page : source.article.page;
  const top = local
    ? Math.max(0, source.top - 0.45)
    : (source.paragraph.top - 5) / 8.2;
  const bottom = local
    ? Math.min(100, source.bottom + 0.7)
    : (source.paragraph.bottom + 5) / 8.2;
  const left = local ? Math.max(0, source.left - 0.6) : 5.5;
  const right = local ? Math.min(100, source.right + 0.6) : 94.5;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"opening" | "ready" | "failed">("opening");
  const marker = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    const abort = new AbortController();
    let task: ReturnType<typeof getDocument> | undefined;
    let render: RenderTask | undefined;
    async function paint(node: HTMLCanvasElement) {
      let data: ArrayBuffer;
      if ("file" in source) {
        data = await source.file.arrayBuffer();
      } else {
        const res = await fetch(basePath + "/claims/" + source.book.file, {
          signal: abort.signal,
        });
        if (!res.ok) throw new Error("Missing source");
        data = await res.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", data);
        const hex = Array.from(new Uint8Array(digest), (n) =>
          n.toString(16).padStart(2, "0"),
        ).join("");
        if (hex !== source.book.sha256) throw new Error("Different edition");
      }
      if (abort.signal.aborted) return;
      task = getDocument({ data, useWasm: false, stopAtErrors: true });
      const pdf = await task.promise;
      if (abort.signal.aborted) return;
      const sheet = await pdf.getPage(page);
      if (abort.signal.aborted) return;
      const unit = sheet.getViewport({ scale: 1 });
      const viewport = sheet.getViewport({
        scale: Math.min(3, 2200 / Math.max(unit.width, unit.height)),
      });
      node.width = Math.ceil(viewport.width);
      node.height = Math.ceil(viewport.height);
      render = sheet.render({ canvas: node, viewport });
      await render.promise;
      if (!abort.signal.aborted) setState("ready");
    }
    void paint(target).catch(() => {
      if (!abort.signal.aborted) setState("failed");
    });
    return () => {
      abort.abort();
      render?.cancel();
      void task?.destroy();
    };
  }, [source, page, attempt]);

  useEffect(() => {
    const pin = marker.current;
    if (!pin) return;
    const holder = pin.closest(".cv-page-scroll");
    if (!holder) return;
    function center() {
      if (pin && holder) {
        const rect = pin.getBoundingClientRect();
        holder.scrollTop +=
          rect.top -
          holder.getBoundingClientRect().top -
          (holder.clientHeight - rect.height) * 0.4;
        holder.scrollLeft +=
          rect.left -
          holder.getBoundingClientRect().left -
          Math.max(14, (holder.clientWidth - rect.width) / 2);
      }
    }
    const observer = new ResizeObserver(center);
    observer.observe(holder);
    observer.observe(pin);
    center();
    return () => observer.disconnect();
  }, [state, zoom]);
  return (
    <div className="cv-page-scroll" data-zoom={zoom}>
      {state === "opening" && <p role="status">Checking the original PDF…</p>}
      {state === "failed" && (
        <div role="alert">
          {local
            ? "Couldn’t draw this page."
            : "Couldn’t verify this page against the indexed PDF."}{" "}
          <button
            className="cv-inline"
            onClick={() => {
              setState("opening");
              setAttempt(attempt + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}
      <div className="cv-canvas" hidden={state !== "ready"}>
        <canvas ref={canvas} aria-label={title + ", page " + page} role="img" />
        {state === "ready" && cited === page && (
          <span
            ref={marker}
            className="cv-pin"
            data-testid="claim-highlight"
            aria-hidden="true"
            style={{
              top: top + "%",
              height: bottom - top + "%",
              left: left + "%",
              width: right - left + "%",
            }}
          />
        )}
      </div>
    </div>
  );
}
