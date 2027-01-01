import { ArrowUpRight, FileText, Minus, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import type { TableLookup } from "@/lib/generated/types.gen";
import { bandAt, readUnits, type Band } from "@/lib/table-intervals";
import { focusTrigger } from "@/lib/dialog";
import { replay } from "@/lib/policy";
import type { BenchmarkSource } from "./report-proof";
import "./table-trial.css";

function OpenRow({
  band,
  open,
}: {
  band: Band;
  open: (e: BenchmarkSource) => void;
}) {
  const { source } = band;
  const doc = source.document;
  const content = (
    <>
      <FileText size={15} /> Open row <ArrowUpRight size={14} />
    </>
  );
  return replay ? (
    <button
      className="trial-proof"
      aria-haspopup="dialog"
      onClick={focusTrigger(() =>
        open({ index: 1, source, purpose: "Example row" }),
      )}
    >
      {content}
    </button>
  ) : (
    <a
      className="trial-proof"
      target="_blank"
      rel="noopener noreferrer"
      href={
        "https://github.com/CasperLukeT/CiteVault/blob/main/data/seed/docs/" +
        doc.family +
        "-v" +
        doc.version +
        ".pdf"
      }
    >
      {content}
    </a>
  );
}

interface Props {
  point: TableLookup;
  bands: Band[];
  open: (e: BenchmarkSource) => void;
}

export function TableTrial({ point, bands, open }: Props) {
  const money = point.kind === "purchase";
  const format = (units: number) =>
    money ? (units / 100).toFixed(2) : String(units);
  const initial = format(point.units);
  const [raw, setRaw] = useState(initial);
  const units = readUnits(point.kind, raw);
  const band = bandAt(bands, units);
  const step = money ? "1¢" : "1 year";
  const low = money ? 1 : 0;
  const high = money ? 99_999_999_999_999 : 99;
  const error = money
    ? "Enter a positive USD amount with up to two decimals."
    : "Enter completed years from 0 to 99.";
  const changed = units !== point.units;
  return (
    <section className="table-trial" aria-label="Explore a policy range">
      <div className="trial-entry">
        <h3>{money ? "Try a different total" : "Change years of service"}</h3>
        <p>
          {money
            ? "Manager · One standard purchase, including tax and delivery."
            : "Full-time for the full calendar year. Count completed years on January 1."}
        </p>
        <div className="trial-controls">
          <label className={money ? undefined : "trial-years"}>
            <span>{money ? "USD" : "Years"}</span>
            <input
              aria-label={money ? "Project total in USD" : "Years of service"}
              inputMode={money ? "decimal" : "numeric"}
              autoComplete="off"
              maxLength={20}
              aria-invalid={!band}
              aria-describedby={band ? undefined : "trial-error"}
              value={raw}
              onChange={(event) => setRaw(event.target.value)}
            />
          </label>
          <div className="trial-steps">
            <button
              type="button"
              disabled={units === undefined || units <= low}
              onClick={() => units !== undefined && setRaw(format(units - 1))}
            >
              <Minus size={13} />
              <span className="sr-only">Subtract </span>
              {step}
            </button>
            <button
              type="button"
              disabled={units === undefined || units >= high}
              onClick={() => units !== undefined && setRaw(format(units + 1))}
            >
              <Plus size={13} />
              <span className="sr-only">Add </span>
              {step}
            </button>
          </div>
          <button
            type="button"
            className="trial-reset"
            disabled={raw === initial}
            aria-label="Restore original value"
            title="Restore original value"
            onClick={() => setRaw(initial)}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
      <div className="trial-result">
        <div role="status" aria-atomic="true">
          {band ? (
            <>
              <span className="trial-label">
                {band.label.replaceAll("USD ", "USD\u00a0")}
              </span>
              <strong>{band.left}</strong>
              <span>
                {money ? "Evidence" : "Standard notice"} · {band.right}
              </span>
            </>
          ) : (
            <span id="trial-error">{error}</span>
          )}
        </div>
        {band && <OpenRow band={band} open={open} />}
      </div>
      <p className="trial-note">
        {changed
          ? "Your example stays in this tab. The recorded question and score below are unchanged."
          : "Change the value to check another row. The original question and score stay below."}
      </p>
    </section>
  );
}
