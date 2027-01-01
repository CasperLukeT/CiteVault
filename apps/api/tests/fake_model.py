"""Record provider calls and return fixture vectors or a small structured answer."""

import json
from collections.abc import AsyncIterator, Sequence

from citevault.adapters.llm.gemini import ProviderUnavailable
from citevault.application.query import local_models
from citevault.domain.embedding import EmbeddingInput, Vector
from citevault.domain.generation import Delta, Prompt, Usage
from citevault.export import scenarios

CURRENT = next(s.request for s in scenarios() if s.slug == "current")


class FakeModel:
    def __init__(self) -> None:
        self.inputs: list[EmbeddingInput] = []
        self.prompts: list[Prompt] = []
        self.status: int | None = None
        self.rewrite = CURRENT.question

    async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
        self.inputs.extend(batch)
        if self.status:
            raise ProviderUnavailable(self.status)
        return await local_models().fixtures.embed(batch)

    async def generate(self, prompt: Prompt) -> AsyncIterator[Delta]:
        self.prompts.append(prompt)
        payload = json.loads(prompt.payload)
        if "sources" not in payload:
            data = json.dumps({"question": self.rewrite})
        else:
            source = next(s for s in payload["sources"] if "Maximum: USD 300" in s["text"])
            data = json.dumps(
                {
                    "decision": "answer",
                    "claims": [
                        {
                            "quote": source["text"],
                            "statement": source["text"],
                            "source": source["id"],
                        }
                    ],
                }
            )
        yield Delta("", ready=True)
        for i in range(0, len(data), 17):
            yield Delta(data[i : i + 17])
        yield Delta(
            "",
            model_version=prompt.model,
            usage=Usage(total_tokens=30, input_tokens=20, output_tokens=10),
            stop="STOP",
        )
