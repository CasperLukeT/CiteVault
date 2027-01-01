import { ArrowUpRight, Check, FileText, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { replay, type Evidence } from "@/lib/policy";
import { focusTrigger } from "@/lib/dialog";
import {
  followUpPath,
  scalePath,
  type FollowUpPosition,
  type ScalePosition,
} from "@/lib/report-navigation";

const repo = "https://github.com/CasperLukeT/CiteVault";

export type BenchmarkSource = Evidence & {
  purpose?: "Required evidence" | "Leading passage" | "Example row";
};

export function SourceProof({
  evidence,
  open,
  purpose = "Required evidence",
}: {
  evidence: Evidence;
  open: (e: BenchmarkSource) => void;
  purpose?: BenchmarkSource["purpose"];
}) {
  const {
    document: doc,
    page,
    heading,
    section_path,
    content,
  } = evidence.source;
  const suffix = doc.source_type === "pdf" ? ".pdf" : ".md";
  const href =
    repo +
    "/blob/main/data/seed/docs/" +
    doc.family +
    "-v" +
    doc.version +
    suffix;
  const inner = (
    <>
      <FileText size={17} />
      <span>
        <strong>
          {doc.title} v{doc.version} · {heading}
        </strong>
        <span>
          {doc.source_type === "pdf" ? "p. " + page + " · " : ""}§{" "}
          {section_path} · {content}
        </span>
      </span>
      <ArrowUpRight size={16} />
    </>
  );
  return replay ? (
    <button
      className="proof"
      aria-haspopup="dialog"
      onClick={focusTrigger(() => open({ ...evidence, purpose }))}
    >
      {inner}
    </button>
  ) : (
    <a className="proof" href={href} target="_blank" rel="noopener noreferrer">
      {inner}
    </a>
  );
}

export function CopyCaseLink({
  target,
}: {
  target: string | FollowUpPosition | ScalePosition;
}) {
  const [state, setState] = useState<"ready" | "copied" | "manual">("ready");
  const input = useRef<HTMLInputElement>(null);
  // The study is public. Do not copy any query string, persona or local server address.
  const url =
    "https://casperluket.github.io/CiteVault/#results/" +
    (typeof target === "string"
      ? encodeURIComponent(target)
      : "method" in target
        ? scalePath(target)
        : followUpPath(target));
  useEffect(() => {
    if (state === "manual") {
      input.current?.focus();
      input.current?.select();
    }
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("ready"), 2400);
    return () => window.clearTimeout(timer);
  }, [state]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("manual");
    }
  }
  return state === "manual" ? (
    <label className="case-url">
      Copy public link
      <input
        ref={input}
        value={url}
        readOnly
        onFocus={(event) => event.target.select()}
      />
    </label>
  ) : (
    <button className="jump-outcome" onClick={copy} aria-live="polite">
      {state === "copied" ? (
        <>
          <Check size={14} /> Link copied
        </>
      ) : (
        <>
          <Link2 size={14} />{" "}
          {typeof target !== "string" && "method" in target
            ? "Copy comparison link"
            : "Copy case link"}
        </>
      )}
    </button>
  );
}
