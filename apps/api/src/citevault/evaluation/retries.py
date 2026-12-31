"""Check the retry arm against its own public question, vector and answer fixtures."""

from pydantic import TypeAdapter

from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.adapters.llm.recordings import Recordings
from citevault.domain.assistance import Gate
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.generation import Draft
from citevault.domain.search import PassageMatch
from citevault.evaluation.answers import compared, grade, totals
from citevault.evaluation.dataset import EVAL
from citevault.evaluation.summary import AnswerCase, RetryCase, RetryStudy
from citevault.rag.guardrails import MIN_SCORE
from citevault.rag.prompts import prompt_for, replay_key, rewrite_prompt
from citevault.rag.rewrite import audit
from citevault.rag.verification import verify
from citevault.record_rewrites import ANSWERS, DIRECTORY, FILE, existing, inputs


def verify_trials(rows: list[AnswerCase], library: dict[str, PassageMatch]) -> RetryStudy:
    trials = TypeAdapter(tuple[RetryCase, ...]).validate_json(
        (EVAL / "rewrite_report.json").read_bytes()
    )
    rewrites = Recordings.load(FILE)
    outputs = existing(ANSWERS)
    vectors = FixtureProvider.load(DIRECTORY)
    outcomes = {r.id: r.answer for r in rows}
    calls = []
    for trial, (case, trace) in zip(trials, inputs(), strict=True):
        prompt = rewrite_prompt(case.request)
        key = replay_key(case.request, trace, (), prompt)
        entry = rewrites.find(key, prompt)
        if trial.id != case.id or trial.initial_key != key or entry is None:
            raise ValueError("Unexpected rewrite input")
        calls.append(entry)
        info = audit(case.request, trace, entry.response.text, entry.response.info("recorded"))
        if info != trial.rewrite:
            raise ValueError("Rewritten question differs from recording")
        if info.search_text:
            vectors.lookup(EmbeddingInput.question(info.search_text))
        strong = [score >= MIN_SCORE for score in trial.best_scores]
        if len(strong) != len(trace.ranking):
            raise ValueError("Wrong number of edition scores")
        gate = Gate.READY if all(strong) else Gate.PARTIAL if any(strong) else Gate.WEAK
        if gate != trial.gate or (not info.used and trial.best_scores != info.initial_scores):
            raise ValueError("Unexpected retry decision")
        if gate == Gate.WEAK:
            if trial.answer_key or trial.context or trial.result != outcomes[case.id]:
                raise ValueError("A weak retry changed the answer without evidence")
            continue
        selected = tuple(library[k] for k in trial.context)
        if not selected or any(not case.persona.permits(p.document.min_role) for p in selected):
            raise ValueError("Unexpected retry context")
        retried = trace.model_copy(update={"rewrite": info})
        followup = prompt_for(case.request, case.persona, selected)
        answer_key = replay_key(case.request, retried, selected, followup)
        answer = outputs.find(answer_key, followup)
        if answer is None or trial.answer_key != answer_key:
            raise ValueError("Missing second generation")
        calls.append(answer)
        checked = verify(case.request, Draft.model_validate_json(answer.response.text), selected)
        if grade(case, checked.answer) != trial.result:
            raise ValueError("The published retry does not match the recorded answer")
        outcomes[case.id] = trial.result

    return RetryStudy(
        effect=compared([r.answer for r in rows], [outcomes[r.id] for r in rows]),
        trials=trials,
        searches=sum(t.rewrite.used for t in trials),
        answer_calls=len(calls) - len(trials),
        failed_attempts=sum(len(c.failed_statuses) for c in calls),
        total_tokens=sum(c.response.usage.total_tokens for c in calls),
        totals=totals(list(outcomes.values())),
    )
