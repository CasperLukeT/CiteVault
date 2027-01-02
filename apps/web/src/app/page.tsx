import { Workspace } from "@/components/workspace";
import { caseMetadata } from "./case-metadata";

export const metadata = caseMetadata(
  "",
  "CiteVault · Which limit applies to a year-end purchase?",
  "Can I claim all $420? Check the budget, deadline and signatures across seven policies. Try your own amounts or find the original passages in 24 PDFs.",
);

export default function Home() {
  return <Workspace />;
}
