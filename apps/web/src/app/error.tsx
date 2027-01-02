"use client";

import { RotateCcw } from "lucide-react";
import { Brand } from "@/components/brand";

export default function FileError({ reset }: { reset: () => void }) {
  return (
    <div className="desk">
      <header className="masthead">
        <Brand />
      </header>
      <main className="loading" role="alert">
        <h1>This file couldn’t open</h1>
        <p>
          Something went wrong while displaying the page. Try opening the file
          again.
        </p>
        <button className="text-link" onClick={reset}>
          <RotateCcw size={16} /> Try again
        </button>
      </main>
    </div>
  );
}
