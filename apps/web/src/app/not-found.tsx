import { ArrowRight } from "lucide-react";
import { Brand } from "@/components/brand";

export default function MissingPage() {
  const home = (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + "/";
  return (
    <div className="desk">
      <header className="masthead">
        <Brand />
        <span className="mast-label">Index / 404</span>
      </header>
      <main className="loading missing-file">
        <h1>File not found</h1>
        <p>
          There’s no page at this address. Open the receipt or browse the policy
          files.
        </p>
        <a className="text-link" href={home}>
          Open the receipt <ArrowRight size={17} />
        </a>
        <a className="text-link" href={home + "#workspace"}>
          Browse policies <ArrowRight size={17} />
        </a>
      </main>
    </div>
  );
}
