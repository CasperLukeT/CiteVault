import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { scenarios, type Scenario } from "@/lib/policy";
import "./question-guide.css";

const notes: Record<string, [string, string]> = {
  compare: [
    "Trace the limit",
    "Select either amount to see the exact row in the policy. Then try a purchase to see which limit applies on your date.",
  ],
  current: [
    "Which version applies?",
    "This question asks for one limit. Open the source and use the effective date to see which version applied on an earlier day.",
  ],
  lodging: [
    "What if a file is missing?",
    "Hide the older policy below the sources. Notice what happens to the price change. Clear the box to bring it back.",
  ],
  support: [
    "Find the right promise",
    "The first reply and the time to restore service are different promises. Open the source to see both in the same row.",
  ],
  release: [
    "Look for the exception",
    "Open the deployment rule. A weekday and a time can look right until you check what happens on a holiday.",
  ],
  access: [
    "Try a different role",
    "Keep the question and change the role above. Compare Employee with HR & Security. Only the files the selected role can read count.",
  ],
  unknown: [
    "Know when to stop",
    "Paid leave and paid study leave are different benefits. Open “How we searched” to see why a similar policy may not answer the question.",
  ],
  filing: [
    "Check the fine print",
    "Open each filing rule to check the number of days. Use “Check the answer” to see how CiteVault compared the two versions.",
  ],
};

export function QuestionGuide({
  active,
  choose,
  close,
}: {
  active: Scenario;
  choose: (next: Scenario) => void;
  close: () => void;
}) {
  const position = scenarios.findIndex((item) => item.slug === active.slug);
  const next = scenarios[position + 1];
  const previous = scenarios[position - 1];
  const [title, tip] = active.request.omit_earlier_evidence
    ? [
        "Only one version is visible",
        "CiteVault can’t confirm the change. Clear the box below the answer to bring back the earlier version.",
      ]
    : (notes[active.slug] ?? [
        "Check a policy answer",
        "Open a numbered source to read the original wording. You can also try the example questions with your current role.",
      ]);
  function go(item: Scenario) {
    choose(item);
    requestAnimationFrame(() => {
      const target = document.getElementById("question-guide");
      target?.focus({ preventScroll: true });
    });
  }
  return (
    <aside
      id="question-guide"
      className="question-guide"
      aria-label="Question guide"
      tabIndex={-1}
    >
      <div>
        <strong>{title}</strong>
        {position >= 0 && (
          <span>
            {position + 1} / {scenarios.length}
          </span>
        )}
      </div>
      <p>{tip}</p>
      <div>
        {previous && (
          <button onClick={() => go(previous)}>
            <ArrowLeft size={14} />
            Previous
          </button>
        )}
        {next ? (
          <button onClick={() => go(next)}>
            {position < 0 ? "Try the examples" : "Next question"}
            <ArrowRight size={14} />
          </button>
        ) : (
          <button onClick={close}>
            Finish guide
            <Check size={14} />
          </button>
        )}
      </div>
    </aside>
  );
}
