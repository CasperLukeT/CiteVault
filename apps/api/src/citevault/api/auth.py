import hashlib

from fastapi import HTTPException, Request, Response
from itsdangerous import BadData, URLSafeTimedSerializer

from citevault.domain.policy import Persona
from citevault.domain.search import Contract

_COOKIE = "citevault_persona"
_LIFETIME = 60 * 60 * 4


class DemoSession(Contract):
    persona: Persona


class CurrentSession(DemoSession):
    allow_upload: bool


class SessionCookie:
    def __init__(self, secret: str) -> None:
        self.signer = URLSafeTimedSerializer(
            secret,
            salt="citevault.demo.persona.v1",
            signer_kwargs={"digest_method": hashlib.sha256},
        )

    def issue(self, request: Request, response: Response, session: DemoSession) -> None:
        response.set_cookie(
            _COOKIE,
            self.signer.dumps(session.persona.value),
            max_age=_LIFETIME,
            path="/api/v1",
            secure=request.url.scheme == "https",
            httponly=True,
            samesite="lax",
        )

    def read(self, request: Request) -> Persona:
        try:
            role = Persona(self.signer.loads(request.cookies.get(_COOKIE, ""), max_age=_LIFETIME))
        except (BadData, ValueError) as error:
            raise HTTPException(status_code=401, detail="Choose a demo persona.") from error
        # A second tab can change this browser's cookie. The hint can only deny access.
        expected = request.headers.get("X-CiteVault-Expected-Persona")
        if expected is not None and expected != role.value:
            raise HTTPException(
                status_code=409, detail="Your demo session changed. Reload this tab."
            )
        return role
