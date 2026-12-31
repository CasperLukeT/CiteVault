"""Small JSON requests and generic error responses with no raw validation inputs."""

from collections.abc import Mapping
from http import HTTPStatus
from typing import Any, Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import Field
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from citevault.domain.search import Contract

MAX_JSON = 16 * 1024
MEDIA_TYPE = "application/problem+json"
ERROR_RESPONSE: dict[int | str, dict[str, Any]] = {
    "default": {
        "description": "Request failed before any event stream started.",
        "content": {MEDIA_TYPE: {"schema": {"$ref": "#/components/schemas/RequestProblem"}}},
    }
}


class RequestProblem(Contract):
    type: Literal["about:blank"] = "about:blank"
    title: str
    status: int = Field(ge=400, le=599)
    detail: str = Field(max_length=240)


def problem(status: int, detail: str, headers: Mapping[str, str] | None = None) -> JSONResponse:
    error = RequestProblem(title=HTTPStatus(status).phrase, status=status, detail=detail)
    return JSONResponse(
        error.model_dump(mode="json"), status_code=status, media_type=MEDIA_TYPE, headers=headers
    )


class SmallJsonRequests:
    """Bound the stream before JSON decoding, including requests without Content-Length."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope["method"] != "POST"
            or scope["path"] == "/api/v1/documents"
        ):
            await self.app(scope, receive, send)
            return
        total = 0

        async def limited() -> Message:
            nonlocal total
            message = await receive()
            if message["type"] == "http.request":
                total += len(message.get("body", b""))
                if total > MAX_JSON:
                    raise HTTPException(413, "Request exceeds 16 KiB.")
            return message

        await self.app(scope, limited, send)


def install(app: FastAPI) -> None:
    app.add_middleware(SmallJsonRequests)

    @app.exception_handler(HTTPException)
    async def http_error(_: Request, error: HTTPException) -> JSONResponse:
        return problem(error.status_code, error.detail, error.headers)

    @app.exception_handler(RequestValidationError)
    async def invalid(_: Request, error: RequestValidationError) -> JSONResponse:
        # Keep the action helpful without echoing a private query, URL or the user's file data.
        return problem(422, "Check the request fields, document identifier and selected editions.")
