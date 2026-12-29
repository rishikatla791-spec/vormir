"""Signing in to an MCP server: OAuth 2.1 as the MCP specification asks for it (2026-07-28, Authorization).

  1. The server answers 401 and says where its metadata is (RFC 9728); if it doesn't, the well-known places are tried.
  2. The metadata names the authorization server, whose own metadata (RFC 8414 or OpenID) gives the addresses. A document
     that says it belongs to someone else isn't used.
  3. Vormir registers itself there (RFC 7591), or uses an app the user made. Its id is kept with the authorization server
     and the address it was made for, and used nowhere else.
  4. The user signs in in their own browser: PKCE (S256), a single-use state, the resource the token is for (RFC 8707),
     and the answer must come from the authorization server that was asked (RFC 9207).

Client ID Metadata Documents, the newer way to do step 3, need an address that is always online; Vormir runs on the
user's PC, so it registers. Nothing here stores anything: mcp_servers.py does.
"""
from __future__ import annotations

import time
from urllib.parse import quote, urlencode, urljoin, urlsplit

import requests

from mcp_client import CONNECT_S, MAX_REDIRECTS, McpError, check_url, is_loopback, origin

READ_S = 20
MAX_DOCUMENT = 512 * 1024
EARLY_S = 60                  # a token is renewed this long before it ends
DEFAULT_LIFE_S = 3600
MAX_ADDRESS = 2000


class NeedsClient(McpError):
    """The authorization server lets nobody register by themselves: the user makes an app there first."""

    def __init__(self, issuer: str):
        self.issuer = issuer
        super().__init__("This server needs an app of your own: create one in its developer settings, then paste its client ID here. "
                         "A personal access token works too.")


class Refused(McpError):
    """The authorization server says no: this sign-in, or this refresh token, is over."""


def _read(r: requests.Response) -> dict:
    try:
        raw = r.raw.read(MAX_DOCUMENT + 1, decode_content=True)
        if len(raw) > MAX_DOCUMENT:
            return {}
        r._content = raw
        body = r.json()
        return body if isinstance(body, dict) else {}
    except Exception:                       # not JSON, or the connection broke: as good as nothing
        return {}
    finally:
        r.close()


def _get(session: requests.Session, url: str, local: bool) -> dict:
    for _ in range(MAX_REDIRECTS + 1):
        check_url(url, loopback=local)
        try:
            r = session.get(url, headers={"Accept": "application/json"}, timeout=(CONNECT_S, READ_S), allow_redirects=False, stream=True)
        except Exception:                   # nothing there, or an address that isn't public
            return {}
        if r.status_code in (301, 302, 307, 308) and r.headers.get("Location"):
            url = urljoin(url, r.headers["Location"])
            r.close()
            continue
        return _read(r) if r.status_code == 200 else (r.close() or {})
    return {}


def _post(session: requests.Session, url: str, **what) -> tuple[int, dict]:
    try:
        r = session.post(url, timeout=(CONNECT_S, READ_S), allow_redirects=False, stream=True, **what)
    except Exception as exc:
        raise McpError(f"Couldn't reach {urlsplit(url).hostname} to sign in.") from exc
    return r.status_code, _read(r)


def _reason(status: int, body: dict) -> str:
    return str(body.get("error_description") or body.get("error") or body.get("message") or f"HTTP {status}")[:200]


# --------------------------------------------------------------------------- where to sign in
def _well_known(base: str, name: str) -> list[str]:
    at = urlsplit(base)
    root, path = f"{at.scheme}://{at.netloc}/.well-known/{name}", at.path.rstrip("/")
    return [root + path, root] if path else [root]


def _resource(server: str, claimed) -> str:
    """The server as the token's audience: what its metadata calls it, when that is this server."""
    if not isinstance(claimed, str) or not claimed:
        return server.split("#")[0]
    mine, theirs = urlsplit(server), urlsplit(claimed)
    path = theirs.path.rstrip("/")
    if origin(claimed) != origin(server) or not (mine.path.rstrip("/") == path or mine.path.startswith(path + "/")):
        raise McpError("The server's sign-in information belongs to another server, so Vormir doesn't use it.")
    return claimed


def _authorization_server(session: requests.Session, issuer: str, local: bool) -> dict:
    at = urlsplit(issuer)
    root, path = f"{at.scheme}://{at.netloc}", at.path.rstrip("/")
    places = [f"{root}/.well-known/oauth-authorization-server{path}", f"{root}/.well-known/openid-configuration{path}"]
    if path:
        places.append(f"{root}{path}/.well-known/openid-configuration")
    for place in places:
        found = _get(session, place, local)
        if found.get("issuer") == issuer and found.get("authorization_endpoint") and found.get("token_endpoint"):
            return found
    raise McpError("The server wants a sign-in, but its sign-in page couldn't be found or doesn't check out. Paste a token instead, if it gives you one.")


def discover(session: requests.Session, server: str, metadata_url: str = "", scope: str = "") -> dict:
    """Everything the sign-in needs to know: a plan that can be kept as JSON."""
    local = is_loopback(server)
    about: dict = {}
    for place in ([metadata_url] if metadata_url else []) + _well_known(server, "oauth-protected-resource"):
        about = _get(session, place, local)
        if about:
            break
    issuers = [i for i in about.get("authorization_servers") or [] if isinstance(i, str)] if about else []
    # Servers older than June 2025 are their own authorization server and say nothing.
    issuer = issuers[0] if issuers else "{0.scheme}://{0.netloc}".format(urlsplit(server))
    check_url(issuer, loopback=local)
    found = _authorization_server(session, issuer, local)
    if "S256" not in (found.get("code_challenge_methods_supported") or []):
        raise McpError("The server's sign-in doesn't offer PKCE, which keeps it safe, so Vormir doesn't use it. Paste a token instead.")
    plan = {"resource": _resource(server, about.get("resource")), "issuer": issuer, "authorize": found["authorization_endpoint"],
            "token": found["token_endpoint"], "register": found.get("registration_endpoint") or "",
            "says_issuer": found.get("authorization_response_iss_parameter_supported") is True,
            "methods": [m for m in found.get("token_endpoint_auth_methods_supported") or [] if isinstance(m, str)]}
    for key in ("authorize", "token", "register"):
        if plan[key]:
            check_url(plan[key], loopback=local)
    scopes = scope.split() or [s for s in about.get("scopes_supported") or [] if isinstance(s, str)]
    if scopes and "offline_access" in (found.get("scopes_supported") or []) and "offline_access" not in scopes:
        scopes.append("offline_access")
    return {**plan, "scope": " ".join(scopes)}


# --------------------------------------------------------------------------- who Vormir is there
def register(session: requests.Session, plan: dict, redirect: str) -> dict:
    if not plan["register"]:
        raise NeedsClient(plan["issuer"])
    offered = plan["methods"]
    method = next((m for m in ("none", "client_secret_post", "client_secret_basic") if m in offered), "none")
    about = {"client_name": "Vormir", "redirect_uris": [redirect], "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
             "token_endpoint_auth_method": method, "application_type": "native" if is_loopback(redirect) else "web",
             **({"scope": plan["scope"]} if plan["scope"] else {})}
    status, body = _post(session, plan["register"], json=about)
    if status not in (200, 201) or not isinstance(body.get("client_id"), str):
        raise McpError(f"The server didn't let Vormir register: {_reason(status, body)}. Paste a token instead, if it gives you one.")
    return client(plan, body["client_id"], body.get("client_secret") or "", redirect, body.get("token_endpoint_auth_method") or method)


def client(plan: dict, client_id: str, secret: str, redirect: str, method: str = "", *, own: bool = False) -> dict:
    method = method or ("none" if not secret else "client_secret_basic" if plan["methods"] == ["client_secret_basic"] else "client_secret_post")
    return {"id": client_id, "secret": secret, "method": method, "issuer": plan["issuer"], "redirect": redirect, "own": own}


def authorize_url(plan: dict, who: dict, redirect: str, state: str, challenge: str) -> str:
    ask = {"response_type": "code", "client_id": who["id"], "redirect_uri": redirect, "state": state, "code_challenge": challenge,
           "code_challenge_method": "S256", "resource": plan["resource"], **({"scope": plan["scope"]} if plan["scope"] else {})}
    return f"{plan['authorize']}{'&' if urlsplit(plan['authorize']).query else '?'}{urlencode(ask)}"


# --------------------------------------------------------------------------- the answer, and tokens
def check_answer(plan: dict, answer: dict) -> str:
    """The code in what the browser brought back. The issuer is checked first, before anything it says is believed."""
    said = answer.get("iss")
    if (said and said != plan["issuer"]) or (not said and plan["says_issuer"]):
        raise McpError("The answer didn't come from the sign-in page Vormir opened, so it wasn't used.")
    if answer.get("error"):
        raise McpError("You declined, or the sign-in was cancelled." if answer["error"] == "access_denied" else f"The sign-in failed: {str(answer.get('error_description') or answer['error'])[:200]}")
    if not answer.get("code"):
        raise McpError("The sign-in came back without a code. Try again.")
    return answer["code"]


def _tokens(session: requests.Session, plan: dict, who: dict, fields: dict) -> dict:
    data, headers, login = {**fields, "client_id": who["id"], "resource": plan["resource"]}, {"Accept": "application/json"}, None
    if who["secret"] and who["method"] == "client_secret_basic":
        login = (quote(who["id"], safe=""), quote(who["secret"], safe=""))
    elif who["secret"]:
        data["client_secret"] = who["secret"]
    status, body = _post(session, plan["token"], data=data, headers=headers, auth=login)
    if status != 200 or not isinstance(body.get("access_token"), str):
        # A busy or broken server (429, 5xx) is no answer about the sign-in: it can be tried again.
        over = 400 <= status < 500 and status not in (408, 425, 429)
        raise (Refused if over else McpError)(f"The server {'refused' if over else 'could not finish'} the sign-in: {_reason(status, body)}")
    try:
        life = float(body.get("expires_in") or DEFAULT_LIFE_S)
    except (TypeError, ValueError):
        life = DEFAULT_LIFE_S
    return {"access": body["access_token"], "refresh": body.get("refresh_token") or "", "expires_at": time.time() + life - EARLY_S,
            "scope": str(body.get("scope") or plan["scope"])}


def exchange(session: requests.Session, plan: dict, who: dict, code: str, verifier: str, redirect: str) -> dict:
    return _tokens(session, plan, who, {"grant_type": "authorization_code", "code": code, "redirect_uri": redirect, "code_verifier": verifier})


def renew(session: requests.Session, plan: dict, who: dict, tokens: dict) -> dict:
    fresh = _tokens(session, plan, who, {"grant_type": "refresh_token", "refresh_token": tokens["refresh"]})
    return {**fresh, "refresh": fresh["refresh"] or tokens["refresh"]}
