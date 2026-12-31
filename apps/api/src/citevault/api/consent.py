"""An explicit, local-only developer option. Never infer consent from the presence of a key."""

from ipaddress import ip_address
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

from citevault.domain.search import Contract


class Capabilities(Contract):
    live: bool
    upload: bool
    upload_embeddings: bool


def is_local(request: Request) -> bool:
    if request.client is None:
        return False
    try:
        hosts = [request.client.host]
        for value in request.headers.getlist("x-forwarded-for"):
            hosts.extend(part.strip() for part in value.split(","))
        if not all(ip_address(host).is_loopback for host in hosts):
            return False
        for url in (str(request.url), *request.headers.getlist("origin")):
            parsed = urlsplit(url)
            if parsed.scheme not in {"http", "https"} or parsed.hostname not in {
                "127.0.0.1",
                "localhost",
                "::1",
            }:
                return False
    except ValueError:
        return False
    return True


def require_opt_in(request: Request, enabled: bool) -> None:
    if (
        not enabled
        or not is_local(request)
        or request.headers.getlist("x-citevault-external-processing") != ["allow"]
    ):
        raise HTTPException(
            403, "Live queries require local developer mode and explicit permission."
        )
