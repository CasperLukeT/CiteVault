"""Google Gen AI adapter. Never pass provider exception bodies to clients or logs."""

import asyncio
import json
from collections.abc import AsyncIterator, Sequence
from contextlib import asynccontextmanager
from time import monotonic

from google import genai
from google.genai import errors, types

from citevault.core.config import GeminiSettings
from citevault.domain.embedding import DIMENSIONS, MODEL, EmbeddingInput, Vector, normalize
from citevault.domain.generation import Delta, Prompt, Usage


class ProviderUnavailable(Exception):
    def __init__(self, status: int | None = None) -> None:
        self.status = status
        super().__init__("The model provider is temporarily unavailable.")


class RequestPacer:
    """One start per interval with a shared cooldown after a rate limit."""

    def __init__(self, interval: float) -> None:
        self.interval = interval
        self.next_start = 0.0
        self.lock = asyncio.Lock()
        self.extended = asyncio.Event()

    async def wait(self) -> None:
        async with self.lock:
            while (remaining := self.next_start - monotonic()) > 0:
                self.extended.clear()
                try:
                    async with asyncio.timeout(remaining):
                        await self.extended.wait()
                except TimeoutError:
                    break
            self.next_start = monotonic() + self.interval

    def defer(self, seconds: float) -> None:
        self.next_start = max(self.next_start, monotonic() + seconds)
        self.extended.set()


class GeminiProvider:
    def __init__(
        self, client: genai.Client, interval: float, generation_interval: float = 13
    ) -> None:
        self.client = client
        self.embedding_pacer = RequestPacer(interval)
        self.generation_pacer = RequestPacer(generation_interval)

    async def generate(self, prompt: Prompt) -> AsyncIterator[Delta]:
        await self.generation_pacer.wait()
        yield Delta("", ready=True)
        try:
            response = await self.client.aio.models.generate_content_stream(
                model=prompt.model,
                contents=prompt.payload,
                config=types.GenerateContentConfig(
                    system_instruction=prompt.system,
                    max_output_tokens=prompt.max_tokens,
                    response_mime_type="application/json",
                    response_json_schema=json.loads(prompt.output_schema),
                    automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
                ),
            )
            try:
                async for chunk in response:
                    metadata = chunk.usage_metadata
                    usage = (
                        Usage(
                            input_tokens=metadata.prompt_token_count or 0,
                            output_tokens=metadata.candidates_token_count or 0,
                            total_tokens=metadata.total_token_count or 0,
                        )
                        if metadata
                        else None
                    )
                    candidate = chunk.candidates[0] if chunk.candidates else None
                    stop = (
                        candidate.finish_reason.value
                        if candidate and candidate.finish_reason
                        else None
                    )
                    yield Delta(chunk.text or "", chunk.model_version, usage, stop)
            finally:
                if hasattr(response, "aclose"):
                    await response.aclose()
        except errors.APIError as exc:
            if exc.code == 429:
                self.generation_pacer.defer(65)
            raise ProviderUnavailable(exc.code) from None
        except Exception:
            raise ProviderUnavailable() from None

    async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
        if not batch:
            return []
        if len(batch) > 32:
            raise ValueError("Split input into batches of at most 32 passages")
        # Embedding 2 aggregates bare strings. Explicit Content objects preserve
        # the one-vector-per-passage mapping, including repeated text.
        items = [types.Content(parts=[types.Part.from_text(text=item.text)]) for item in batch]
        for attempt in range(2):
            await self.embedding_pacer.wait()
            try:
                response = await self.client.aio.models.embed_content(
                    model=MODEL,
                    contents=items,
                    config=types.EmbedContentConfig(output_dimensionality=DIMENSIONS),
                )
            except errors.APIError as exc:
                if attempt == 0 and exc.code in (429, 503):
                    self.embedding_pacer.defer(62 if exc.code == 429 else 3)
                    continue
                raise ProviderUnavailable(exc.code) from None
            except Exception:
                raise ProviderUnavailable() from None
            embeddings = response.embeddings or []
            if response.truncated or len(embeddings) != len(batch):
                raise ProviderUnavailable()
            return [normalize(embedding.values or []) for embedding in embeddings]
        raise ProviderUnavailable()


@asynccontextmanager
async def open_gemini(settings: GeminiSettings) -> AsyncIterator[GeminiProvider]:
    client = genai.Client(
        api_key=settings.gemini_api_key.get_secret_value(),
        http_options=types.HttpOptions(
            timeout=25000, retry_options=types.HttpRetryOptions(attempts=1)
        ),
    )
    try:
        yield GeminiProvider(client, settings.embedding_interval, settings.generation_interval)
    finally:
        await client.aio.aclose()
        client.close()
