import { Workspace } from "@/components/workspace";
import { caseMetadata } from "./case-metadata";

export const metadata = caseMetadata(
  "",
  "CiteVault · Which limit applies to this receipt?",
  "A $420 purchase fits the old $500 limit and exceeds the new one by $120. Compare the policy versions, change the purchase date and check both PDF rows.",
);

export default function Home() {
  return <Workspace />;
}
