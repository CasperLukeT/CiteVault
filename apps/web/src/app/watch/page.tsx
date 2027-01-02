import { notFound } from "next/navigation";
import { ArrowUpRight, ChartNoAxesCombined } from "lucide-react";
import { Brand } from "@/components/brand";
import { caseMetadata } from "../case-metadata";
import { Tour } from "./tour";
import "./watch.css";

export const metadata = caseMetadata(
  "watch/",
  "CiteVault in 40 seconds · One receipt, two limits",
  "Follow a $420 purchase across a policy change. Check the original PDF rows and see how a missing source or a change of role affects the answer.",
);

export default function Watch() {
  if (process.env.NEXT_PUBLIC_REPLAY !== "1") notFound();
  const home = (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/";
  return (
    <>
      <header className="masthead watch-header">
        <a className="home-link" aria-label="CiteVault receipt" href={home}>
          <Brand />
        </a>
        <span className="mast-label">Product tour</span>
        <a className="watch-study" href={home + "#results"}>
          <ChartNoAxesCombined size={17} /> Report
        </a>
        <a className="try-demo" href={home + "#workspace"}>
          Try the demo <ArrowUpRight size={17} />
        </a>
      </header>
      <main className="watch">
        <h1>
          Does a <span>$420</span> receipt fit the limit?
        </h1>
        <p className="watch-intro">
          Change the date by one day. See how CiteVault finds the right limit
          and shows the original policy.
        </p>
        <Tour />
        <footer>
          <span>
            Recorded in the public demo with fictional policies. Edited for
            pace.
          </span>
          <a href="https://github.com/CasperLukeT/CiteVault">
            View on GitHub <ArrowUpRight size={15} />
          </a>
        </footer>
      </main>
    </>
  );
}
