import { useEffect, useRef, useState } from "react";
import { GlobalWorkerOptions, getDocument, type RenderTask } from "pdfjs-dist";
import { basePath } from "@/lib/policy";
import type { Source } from "@/lib/claims/archive";
GlobalWorkerOptions.workerSrc = basePath + "/pdfjs/pdf.worker.min.mjs";

type Props = { source: Source; page: number; url: string; zoom: boolean };
export default function PageView({ source, page, url, zoom }: Props) {
  const { article, paragraph, book } = source;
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
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error("Missing source");
      const data = await res.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", data);
      const hex = Array.from(new Uint8Array(digest), (n) =>
        n.toString(16).padStart(2, "0"),
      ).join("");
      if (hex !== book.sha256) throw new Error("Different edition");
      if (abort.signal.aborted) return;
      task = getDocument({ data, useWasm: false, stopAtErrors: true });
      const pdf = await task.promise;
      if (abort.signal.aborted) return;
      const sheet = await pdf.getPage(page);
      if (abort.signal.aborted) return;
      const viewport = sheet.getViewport({ scale: 2.5 });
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
  }, [url, book.sha256, page, attempt]);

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
          Couldn’t verify this page against the indexed PDF.{" "}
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
        <canvas
          ref={canvas}
          aria-label={book.title + ", page " + page}
          role="img"
        />
        {state === "ready" && article.page === page && (
          <span
            ref={marker}
            className="cv-pin"
            data-testid="claim-highlight"
            aria-hidden="true"
            style={{
              top: (paragraph.top - 5) / 8.2 + "%",
              height: (paragraph.bottom - paragraph.top + 10) / 8.2 + "%",
            }}
          />
        )}
      </div>
    </div>
  );
}
