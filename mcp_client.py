"""A client for the Model Context Protocol: how Vormir uses the tools of any MCP server.

Two eras of the protocol are spoken, because both are in use:
  modern   2026-07-28. No handshake and no session: every request says its version, and over HTTP repeats what it is
           about in headers (Mcp-Method, Mcp-Name, Mcp-Param-*).
  legacy   2025-11-25 and earlier. An `initialize` handshake, and over HTTP perhaps a session id.
A server is asked the modern way first; one that doesn't understand is greeted the old way.

Two ways to reach one: HttpServer (an address) and StdioServer (a program on this PC, desktop app only).

Not spoken: the HTTP+SSE transport of 2024-11-05, deprecated since 2025. Vormir offers servers no capabilities, so none
may ask it for sampling, roots or elicitation; one that does anyway gets a clear answer.

Nothing here knows about Vormir's users, storage or models: that is mcp_servers.py.
Spec: https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
"""
from __future__ import annotations

import base64
import itertools
import json
import logging
import os
import queue
import re
import shutil
import signal
import subprocess
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Iterable, Iterator
from urllib.parse import urljoin, urlsplit

import requests

logger = logging.getLogger("vormir.mcp")

MODERN = "2026-07-28"
LEGACY = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
CLIENT = {"name": "Vormir", "version": "1.0.0"}
META = "io.modelcontextprotocol/"

UNSUPPORTED_VERSION, HEADER_MISMATCH, MISSING_CAPABILITY = -32022, -32020, -32021
MODERN_ERRORS = {UNSUPPORTED_VERSION, HEADER_MISMATCH, MISSING_CAPABILITY}

CONNECT_S = 10
OPEN_S = 20                      # one step of getting to know a server
START_S = 90                     # a local one: the first run of an npx server downloads it
PROBE_S = 15                     # a local one that doesn't answer the modern question is greeted the old way after this
LEFT_S = 5                       # with less time than this left, a call isn't begun
CALL_S = 100                     # under the 120 seconds AGY's bridge waits (desktop/mcp-bridge.js)
STOP_S = 2
MAX_BYTES = 12 * 1024 * 1024     # one answer
MAX_REDIRECTS = 3
MAX_PAGES, MAX_TOOLS = 50, 400
MAX_SCHEMA, MAX_DESCRIPTION = 16000, 4000
MAX_REQUIRED, MAX_CHALLENGE = 100, 4096
LINE_END = re.compile(rb"\r\n|\n|\r")
MAX_IMAGES, MAX_IMAGE_CHARS = 3, 6_000_000
STDERR_LINES = 30

NO_SESSION = re.compile(rb"session.{0,40}(?:not found|invalid|unknown|expired|terminated|missing|required)|(?:no valid|invalid|unknown|expired|missing) (?:mcp[- ])?session", re.I | re.S)
LOOPBACK = {"127.0.0.1", "localhost", "::1"}
TOOL_NAME = re.compile(r"[\w./ :-]{1,128}", re.ASCII)
HEADER_TOKEN = re.compile(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+")
SAFE_VALUE = re.compile(r"[\x21-\x7e](?:[\x20-\x7e\t]*[\x21-\x7e])?")
# What a local server gets of Vormir's own environment: where things are, never Vormir's keys (as in the official SDKs).
PASSED_ON = (("APPDATA", "COMSPEC", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PATHEXT", "PROCESSOR_ARCHITECTURE",
              "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "TMP",
              "USERNAME", "USERPROFILE", "WINDIR") if os.name == "nt" else ("HOME", "LANG", "LOGNAME", "PATH", "SHELL", "TERM", "TMPDIR", "USER"))


class McpError(Exception):
    """Something went wrong, in words the user can read."""


class RpcError(McpError):
    """The server answered with a JSON-RPC error."""

    def __init__(self, error: dict):
        self.code = error.get("code")
        self.data = error.get("data") if isinstance(error.get("data"), dict) else {}
        super().__init__(str(error.get("message") or f"error {self.code}")[:600])


class NeedsSignIn(McpError):
    """HTTP 401, or a 403 that asks for more rights."""

    def __init__(self, challenge: dict, more_rights: bool = False):
        self.metadata_url = challenge.get("resource_metadata", "")
        self.scope = challenge.get("scope", "")
        self.more_rights = more_rights
        super().__init__("It asks for more rights than you gave it: sign in again." if more_rights else "It needs you to sign in.")


class _HttpFailure(McpError):
    def __init__(self, status: int, detail: str = ""):
        self.status = status
        nothing = status in (404, 405, 406, 410, 415) or status < 300
        super().__init__(f"There is no MCP server at that address (HTTP {status}). Check the address in the service's own docs." if nothing
                         else f"The server answered HTTP {status}{': ' + detail if detail else ''}.")


class _TooSlow(McpError):
    pass


class _SessionLost(McpError):
    pass


# --------------------------------------------------------------------------- small pieces
def check_url(url: str, *, loopback: bool = False) -> str:
    """An address Vormir may talk to: https, or http on this PC when loopback allows it. Which machines a name leads to
    is the session's business (app.py, _pinned_session)."""
    try:
        at = urlsplit(url)
        host = (at.hostname or "").lower()
        _ = at.port
    except ValueError as exc:
        raise McpError("That address isn't valid.") from exc
    if not host or at.username or at.password or re.search(r"[\s\x00-\x1f]", url):
        raise McpError("That address isn't valid. It should look like https://mcp.example.com/mcp")
    if host in LOOPBACK:
        if not loopback:
            raise McpError("An address on this PC works only in the Vormir desktop app.")
        if at.scheme in ("http", "https"):
            return url
    if at.scheme != "https":
        raise McpError("Only https:// addresses are allowed, so nobody on the way can read your keys.")
    return url


def is_loopback(url: str) -> bool:
    return (urlsplit(url).hostname or "").lower() in LOOPBACK


def origin(url: str) -> tuple:
    at = urlsplit(url)
    return at.scheme, (at.hostname or "").lower(), at.port or {"https": 443, "http": 80}.get(at.scheme)


def parse_challenge(header: str) -> dict:
    """The parameters of a WWW-Authenticate: Bearer header."""
    return {k.lower(): (quoted if quoted else bare) for k, quoted, bare in
            re.findall(r'(?<![\w-])([\w-]+)\s*=\s*(?:"([^"]*)"|([^\s,"]+))', (header or "")[:MAX_CHALLENGE])}


def header_value(value) -> str:
    """A value as an HTTP header may carry it: plain ASCII as it is, anything else in the spec's Base64 form."""
    text = ("true" if value else "false") if isinstance(value, bool) else str(value)
    if SAFE_VALUE.fullmatch(text) and not (text.startswith("=?base64?") and text.endswith("?=")):
        return text
    return f"=?base64?{base64.b64encode(text.encode('utf-8')).decode()}?="


def events(chunks: Iterable[bytes]) -> Iterator[str]:
    """The data of each server-sent event, whatever the pieces the stream arrives in."""
    rest, data, seen = bytearray(), [], 0           # seen: how much of rest has no line end in it
    for chunk in chunks:
        rest += chunk
        while True:
            m = LINE_END.search(rest, seen)
            # A lone \r at the end may be half of \r\n: wait for the rest.
            if not m or (m.group() == b"\r" and m.end() == len(rest)):
                seen = m.start() if m else len(rest)
                break
            line, seen = bytes(rest[:m.start()]), 0
            del rest[:m.end()]
            if not line:
                if data:
                    yield "\n".join(data)
                data = []
            elif line.startswith(b"data:"):
                data.append(line[5:].removeprefix(b" ").decode("utf-8", "replace"))
    rest = bytes(rest).strip(b"\r\n")
    if rest.startswith(b"data:"):
        data.append(rest[5:].removeprefix(b" ").decode("utf-8", "replace"))
    if data:
        yield "\n".join(data)


def header_marks(schema: dict) -> dict:
    """{header name: path of the property} for a tool's x-mcp-header marks. ValueError for a mark that isn't allowed."""
    marks: dict[str, tuple] = {}

    def look(node, path, reachable):
        if isinstance(node, list):
            for item in node:
                look(item, path, False)
            return
        if not isinstance(node, dict):
            return
        if "x-mcp-header" in node and (path or not reachable):
            name = node["x-mcp-header"]
            if not (reachable and isinstance(name, str) and HEADER_TOKEN.fullmatch(name)
                    and node.get("type") in ("string", "integer", "boolean")) or name.lower() in {n.lower() for n in marks}:
                raise ValueError(f"x-mcp-header {name!r}")
            marks[name] = path
        for key, value in node.items():
            if key == "properties" and isinstance(value, dict):
                for prop, sub in value.items():
                    look(sub, (*path, prop), reachable)
            elif key not in ("default", "const", "enum", "examples", "x-mcp-header"):
                look(value, path, False)

    look(schema, (), True)
    return marks


def _short(schema: dict, marks: dict) -> dict:
    """A schema too big to keep: what must be given, and what goes into headers."""
    short: dict = {"type": "object", "required": schema["required"], "properties": {}}
    for name, path in marks.items():
        node = short
        for key in path:
            node = node.setdefault("properties", {}).setdefault(key, {})
        node["x-mcp-header"] = name
        real = schema
        for key in path:
            real = real["properties"][key]
        node["type"] = real["type"]
    return short


def clean_tool(raw, *, http: bool) -> dict | None:
    """What Vormir keeps of a tool's definition, or None when it can't be used."""
    if not isinstance(raw, dict) or not isinstance(raw.get("name"), str) or not TOOL_NAME.fullmatch(raw["name"]):
        return None
    schema = raw.get("inputSchema") if isinstance(raw.get("inputSchema"), dict) else {"type": "object"}
    must = schema.get("required") if isinstance(schema.get("required"), list) else []
    schema = {**schema, "required": [k for k in must if isinstance(k, str) and len(k) <= 200][:MAX_REQUIRED]}
    try:
        marks = header_marks(schema) if http else {}
        size = len(json.dumps(schema))
    except (ValueError, RecursionError) as exc:
        logger.warning("MCP tool %s left out: %s is not allowed", raw["name"], exc if isinstance(exc, ValueError) else "so deep a schema")
        return None
    if size > MAX_SCHEMA:
        schema = _short(schema, marks)
    hints = raw.get("annotations") if isinstance(raw.get("annotations"), dict) else {}
    return {"name": raw["name"], "description": str(raw.get("description") or raw.get("title") or "")[:MAX_DESCRIPTION],
            "inputSchema": schema,
            "readOnly": hints.get("readOnlyHint") is True}


# --------------------------------------------------------------------------- results
@dataclass
class Reply:
    text: str
    is_error: bool = False
    images: list = field(default_factory=list)      # [{"mime", "data" (base64)}]
    held: str = ""                                  # "send" or "remove" when it waits for the user's word


def render(result: dict) -> Reply:
    """A tools/call result as text and pictures."""
    kind = result.get("resultType", "complete")
    if kind == "input_required":
        asks = [str((r.get("params") or {}).get("message") or r.get("method") or "") for r in (result.get("inputRequests") or {}).values()
                if isinstance(r, dict)]
        return Reply("The server wants more before it goes on, which Vormir can't give it here"
                     + (f": {' / '.join(a for a in asks if a)[:600]}" if any(asks) else ".")
                     + " If the tool has an argument for this, ask the user and call it again with it.", True)
    if kind != "complete":
        return Reply(f"The server gave a kind of answer Vormir doesn't know ({str(kind)[:40]}).", True)
    parts, images = [], []
    for block in result.get("content") or []:
        if not isinstance(block, dict):
            continue
        what, res = block.get("type"), block.get("resource") if isinstance(block.get("resource"), dict) else {}
        if what == "text":
            parts.append(str(block.get("text") or ""))
        elif what == "image" and len(images) < MAX_IMAGES and re.fullmatch(r"image/(?:png|jpeg|webp|gif)", str(block.get("mimeType"))) \
                and isinstance(block.get("data"), str) and len(block["data"]) <= MAX_IMAGE_CHARS:
            images.append({"mime": block["mimeType"], "data": block["data"]})
            parts.append(f"[A picture, {block['mimeType']}.]")
        elif what in ("image", "audio"):
            parts.append(f"[{'A picture' if what == 'image' else 'A sound'} that can't be shown here.]")
        elif what == "resource":
            parts.append(str(res["text"]) if isinstance(res.get("text"), str) else f"[A file: {res.get('uri', '')}]")
        elif what == "resource_link":
            parts.append(f"[{block.get('name') or 'Link'}: {block.get('uri', '')}]")
    if not any(p.strip() for p in parts) and "structuredContent" in result:
        parts = [json.dumps(result["structuredContent"], ensure_ascii=False, indent=1)]
    return Reply("\n".join(p for p in parts if p) or "(It answered with nothing.)", result.get("isError") is True, images)


# --------------------------------------------------------------------------- what both ways of reaching a server share
@dataclass(frozen=True)
class Talk:
    """How a server is talked to, found out by open(). Replaced whole, so a request in another thread never sees half of it."""
    era: str = ""
    version: str = ""
    session: str = ""


class _Server:
    http = False

    def __init__(self, era: str = ""):
        self.talk = Talk()
        self.hint = era                 # the era it spoke last time
        self.info: dict = {}
        self._ids = itertools.count(1)
        self._opening = threading.RLock()

    era = property(lambda self: self.talk.era)
    version = property(lambda self: self.talk.version)

    # _exchange(message, timeout, talk, tool) -> the response message; _notify(message, talk). Given by the two below.

    def _request(self, method: str, params: dict, timeout: float, talk: Talk = Talk(), tool: dict | None = None) -> dict:
        if talk.era != "legacy" and method != "initialize":
            params = {**params, "_meta": {META + "protocolVersion": MODERN, META + "clientInfo": CLIENT, META + "clientCapabilities": {}}}
        answer = self._exchange({"jsonrpc": "2.0", "id": next(self._ids), "method": method, "params": params}, timeout, talk, tool)
        if isinstance(answer.get("error"), dict):
            raise RpcError(answer["error"])
        if not isinstance(answer.get("result"), dict):
            raise McpError("The server's answer made no sense.")
        return answer["result"]

    def open(self) -> None:
        """Find out which protocol it speaks, once."""
        with self._opening:
            if not self.talk.era:
                self._find_out()

    def _find_out(self) -> None:
        if self.hint == "legacy":
            try:
                return self._greet()
            except (RpcError, _HttpFailure):
                pass                            # it may have been updated since
        slow = False
        try:
            return self._modern(self._request("server/discover", {}, self._probe_s()))
        except RpcError as exc:
            said = exc.data.get("supported") if exc.code == UNSUPPORTED_VERSION else None
            if isinstance(said, list) and not any(v in LEGACY for v in said):
                raise McpError(f"The server speaks only MCP versions Vormir doesn't: {', '.join(map(str, said))[:120]}.") from exc
            if exc.code in MODERN_ERRORS and said is None:
                raise
        except _TooSlow:
            slow = True
        except _HttpFailure:
            pass
        try:
            self._greet()
        except RpcError:
            if not slow:
                raise
            self._modern(self._request("server/discover", {}, self._first_s()))     # a modern one that was only slow to start

    def _modern(self, found: dict) -> None:
        versions = found.get("supportedVersions")
        if isinstance(versions, list) and MODERN not in versions:
            raise RpcError({"code": UNSUPPORTED_VERSION, "message": "no common version", "data": {"supported": versions}})
        meta = found.get("_meta") if isinstance(found.get("_meta"), dict) else {}
        self._known("modern", MODERN, meta.get(META + "serverInfo") or found.get("serverInfo"), found.get("instructions"))

    def _greet(self) -> None:
        self._session = ""
        done = self._request("initialize", {"protocolVersion": LEGACY[0], "capabilities": {}, "clientInfo": CLIENT}, self._first_s())
        version = done.get("protocolVersion")
        if version not in LEGACY:
            raise McpError(f"The server speaks MCP version {str(version)[:40]}, which Vormir doesn't.")
        self._notify({"jsonrpc": "2.0", "method": "notifications/initialized"}, Talk("legacy", version, self._session))
        self._known("legacy", version, done.get("serverInfo"), done.get("instructions"))

    def _known(self, era: str, version: str, info, instructions) -> None:
        info = info if isinstance(info, dict) else {}
        self.talk, self.hint = Talk(era, version, self._session if era == "legacy" else ""), era
        self.info = {"name": str(info.get("title") or info.get("name") or "")[:80], "instructions": str(instructions or "")[:2000]}

    def list_tools(self) -> list[dict]:
        self.open()
        tools, cursor = [], None
        for _ in range(MAX_PAGES):
            page = self._again("tools/list", {"cursor": cursor} if cursor else {}, OPEN_S)
            tools += [t for t in (clean_tool(raw, http=self.http) for raw in page.get("tools") or []) if t]
            cursor = page.get("nextCursor")
            if not cursor or len(tools) >= MAX_TOOLS:
                break
        return list({t["name"]: t for t in tools}.values())[:MAX_TOOLS]

    def call_tool(self, tool: dict, arguments: dict, timeout: float = CALL_S) -> dict:
        """Run one tool. Never sent twice after an answer was lost: it may have done its work already. timeout is for all of
        it, with starting the server, so whoever waits for this call is never told less than what happened."""
        until = time.monotonic() + timeout
        self.open()
        return self._again("tools/call", {"name": tool["name"], "arguments": arguments}, until - time.monotonic(), tool)

    def _again(self, method: str, params: dict, timeout: float, tool: dict | None = None) -> dict:
        """A request, sent once more when the server had forgotten the session (so it did nothing)."""
        until, talk = time.monotonic() + timeout, self.talk
        for last in (False, True):
            left = until - time.monotonic()
            if left < min(LEFT_S, timeout / 2) or left <= 0:
                raise McpError("The server took too long to start, so nothing was sent to it. Try again: it may be ready now.")
            try:
                return self._request(method, params, left, talk, tool)
            except _SessionLost:
                if last:
                    raise
            with self._opening:
                if self.talk is talk:           # else another call has already opened a new one
                    self._find_out()
                talk = self.talk
        raise AssertionError("unreachable")

    def _first_s(self) -> float:
        return OPEN_S

    _probe_s = _first_s

    def _asked(self, message: dict) -> dict:
        """The answer to a request an old server sends to the client."""
        return {"jsonrpc": "2.0", "id": message["id"], **({"result": {}} if message.get("method") == "ping" else
                {"error": {"code": -32601, "message": "Vormir doesn't offer this."}})}

    def close(self) -> None:
        pass


# --------------------------------------------------------------------------- an address
class HttpServer(_Server):
    """A server at an address. token() gives the access token to send, or None."""
    http = True
    alive = True

    def __init__(self, url: str, headers: dict, session: requests.Session, token: Callable[[], str | None] = lambda: None,
                 era: str = ""):
        super().__init__(era)
        self.url, self.headers, self.session, self.token = url, dict(headers), session, token
        self._session = ""              # what `initialize` gave, until it is part of self.talk

    def _headers(self, message: dict, talk: Talk, tool: dict | None) -> dict:
        out = {"Content-Type": "application/json", "Accept": "application/json, text/event-stream", "User-Agent": f"{CLIENT['name']}/{CLIENT['version']}",
               **self.headers}
        token = self.token()
        if token:
            out["Authorization"] = f"Bearer {token}"
        method, params = message.get("method"), message.get("params") or {}
        if talk.era == "legacy":
            out["MCP-Protocol-Version"] = talk.version
            if talk.session:
                out["Mcp-Session-Id"] = talk.session
        elif method and method != "initialize":
            out.update({"MCP-Protocol-Version": MODERN, "Mcp-Method": method})
            if method == "tools/call":
                out["Mcp-Name"] = header_value(params["name"])
                for name, path in header_marks((tool or {}).get("inputSchema") or {}).items():
                    value = params.get("arguments")
                    for key in path:
                        value = value.get(key) if isinstance(value, dict) else None
                    if value is not None:
                        out[f"Mcp-Param-{name}"] = header_value(value)
        return out

    def _post(self, message: dict, timeout: float, talk: Talk, tool: dict | None = None) -> requests.Response:
        url, headers = self.url, self._headers(message, talk, tool)
        for _ in range(MAX_REDIRECTS + 1):
            try:
                r = self.session.post(url, data=json.dumps(message).encode("utf-8"), headers=headers, stream=True,
                                      timeout=(CONNECT_S, timeout), allow_redirects=False)
            except requests.exceptions.ReadTimeout as exc:
                raise _TooSlow(f"The server took too long to answer (over {timeout:.0f} seconds).") from exc
            except requests.RequestException as exc:
                raise McpError(f"Couldn't reach {urlsplit(url).hostname}. Check the address and your connection.") from exc
            except Exception as exc:            # the address guard refuses inside the connection
                raise McpError(f"Vormir doesn't connect to {urlsplit(url).hostname}: {str(exc)[:160]}") from exc
            if r.status_code not in (307, 308):
                return r
            there = urljoin(url, r.headers.get("Location") or "")
            r.close()
            if origin(there) != origin(self.url):       # the headers hold the user's keys: they go nowhere else
                raise McpError(f"The server has moved to {there[:200]}. If you trust that address, add it instead.")
            url = there
        raise McpError("The server keeps sending Vormir to another address.")

    @staticmethod
    def _chunks(r: requests.Response, deadline: float) -> Iterator[bytes]:
        size = 0
        while True:
            try:
                chunk = r.raw.read1(65536, decode_content=True)
            except Exception as exc:
                raise (_TooSlow("The server took too long to answer.") if "timed out" in str(exc).lower()
                       else McpError("The connection broke before the answer was complete.")) from exc
            if not chunk:
                return
            size += len(chunk)
            if size > MAX_BYTES:
                raise McpError(f"The answer is too big (over {MAX_BYTES // 1048576} MB). Ask for less at once.")
            if time.monotonic() > deadline:
                raise _TooSlow("The server took too long to answer.")
            yield chunk

    def _exchange(self, message: dict, timeout: float, talk: Talk, tool: dict | None = None) -> dict:
        deadline = time.monotonic() + timeout
        r = self._post(message, timeout, talk, tool)
        try:
            if r.status_code == 401 or (r.status_code == 403 and "insufficient_scope" in (r.headers.get("WWW-Authenticate") or "")):
                raise NeedsSignIn(parse_challenge(r.headers.get("WWW-Authenticate") or ""), r.status_code == 403)
            if "text/event-stream" in (r.headers.get("Content-Type") or "") and r.ok:
                answer = self._from_stream(r, message["id"], deadline, talk)
            else:
                answer = self._from_body(r, deadline, talk)
            if message["method"] == "initialize":
                self._session = r.headers.get("Mcp-Session-Id") or ""
            return answer
        finally:
            r.close()

    def _from_stream(self, r: requests.Response, rid, deadline: float, talk: Talk) -> dict:
        for data in events(self._chunks(r, deadline)):
            try:
                got = json.loads(data)
            except ValueError:
                continue
            for m in got if isinstance(got, list) else [got]:
                if not isinstance(m, dict):
                    continue
                if m.get("id") == rid and "method" not in m:
                    return m
                if m.get("method") and m.get("id") is not None:
                    self._notify(self._asked(m), talk)
        raise McpError("The connection ended before the answer came. It may have done its work: check before trying again.")

    def _from_body(self, r: requests.Response, deadline: float, talk: Talk) -> dict:
        raw = b"".join(self._chunks(r, deadline))
        try:
            body = json.loads(raw)
        except ValueError:
            body = None
        body = body[0] if isinstance(body, list) and body else body
        # The spec says 404 for a session it doesn't know; some say 400 "No valid session ID" instead.
        if talk.session and (r.status_code == 404 or r.status_code == 400 and NO_SESSION.search(raw[:2000])):
            raise _SessionLost("The server forgot the session.")
        if isinstance(body, dict) and body.get("jsonrpc") == "2.0" and (r.ok or isinstance(body.get("error"), dict)):
            return body
        if r.ok:
            raise _HttpFailure(r.status_code)
        detail = body.get("message") or body.get("error_description") or body.get("error") if isinstance(body, dict) else ""
        raise _HttpFailure(r.status_code, str(detail or "")[:200])

    def _notify(self, message: dict, talk: Talk) -> None:
        try:
            self._post(message, OPEN_S, talk).close()
        except McpError as exc:
            logger.info("An MCP notification wasn't taken: %s", exc)

    def close(self) -> None:
        self.session.close()


# --------------------------------------------------------------------------- a program on this PC
class StdioServer(_Server):
    """A server that runs as a program here and talks through its input and output."""

    def __init__(self, argv: list[str], env: dict, era: str = ""):
        super().__init__(era)
        self._session = ""
        self.argv, self.env = list(argv), dict(env)
        self.proc: subprocess.Popen | None = None
        self._waiting: dict | None = {}         # None once it has ended: nobody will answer any more
        self._lock = threading.Lock()
        self._stuck = False
        self._out: queue.Queue = queue.Queue()  # written by a thread of its own, so a server that doesn't read holds up nobody
        self._said: deque = deque(maxlen=STDERR_LINES)

    @property
    def alive(self) -> bool:
        return self.proc is None or self.proc.poll() is None

    def _first_s(self) -> float:
        return START_S

    def _probe_s(self) -> float:
        return PROBE_S

    def open(self) -> None:
        with self._opening:
            if self.proc is None:
                self._start()
            super().open()

    def _start(self) -> None:
        env = {**{k: v for k in PASSED_ON if (v := os.environ.get(k)) is not None}, **self.env}
        program = shutil.which(self.argv[0], path=env.get("PATH"))
        if not program:
            hint = " Install Node.js (nodejs.org) first." if self.argv[0] in ("npx", "node", "npm") else " Install uv (docs.astral.sh/uv) first." if self.argv[0] in ("uvx", "uv") else ""
            raise McpError(f"There is no program called {self.argv[0]} on this PC.{hint}")
        how = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {"start_new_session": True}
        try:
            self.proc = subprocess.Popen([program, *self.argv[1:]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                         env=env, cwd=os.path.expanduser("~"), **how)
        except OSError as exc:
            raise McpError(f"{self.argv[0]} couldn't be started: {exc.strerror or exc}") from exc
        threading.Thread(target=self._read, args=(self.proc,), name="mcp-out", daemon=True).start()
        threading.Thread(target=self._send_all, args=(self.proc,), name="mcp-in", daemon=True).start()
        self._errors = threading.Thread(target=self._read_errors, args=(self.proc,), name="mcp-err", daemon=True)
        self._errors.start()

    def _read(self, proc: subprocess.Popen) -> None:
        try:
            while line := proc.stdout.readline(MAX_BYTES + 1):
                if len(line) > MAX_BYTES:
                    logger.warning("A local MCP server sent a line that is too long; it is stopped")
                    break
                try:
                    m = json.loads(line)
                except ValueError:
                    continue                    # some print a greeting there
                if not isinstance(m, dict):
                    continue
                if m.get("method"):
                    if m.get("id") is not None:
                        self._write(self._asked(m))
                    continue
                with self._lock:
                    box = self._waiting.pop(m.get("id"), None) if isinstance(m.get("id"), int) else None
                if box:
                    box.put(m)
        except (OSError, ValueError, McpError):
            pass
        finally:
            self._stop(proc)
            proc.stdout.close()
            with self._lock:
                left, self._waiting = self._waiting, None
            for box in left.values():
                box.put(None)

    def _read_errors(self, proc: subprocess.Popen) -> None:
        try:
            for line in iter(lambda: proc.stderr.readline(2000), b""):
                self._said.append(line.decode("utf-8", "replace").rstrip())
        except (OSError, ValueError):
            pass
        finally:
            proc.stderr.close()

    def _send_all(self, proc: subprocess.Popen) -> None:
        """What is put into self._out, written one after the other; None closes the server's input."""
        try:
            while (data := self._out.get()) is not None:
                self._stuck = True              # until it has been taken
                proc.stdin.write(data)
                proc.stdin.flush()
                self._stuck = False
        except (OSError, ValueError):
            self._stop(proc)                    # it reads no more
        finally:
            try:
                proc.stdin.close()
            except (OSError, ValueError):
                pass

    def _write(self, message: dict) -> None:
        self._out.put(json.dumps(message).encode("ascii") + b"\n")      # escaped, so a program that reads in Windows' own encoding is right too

    def _notify(self, message: dict, talk: Talk) -> None:
        self._write(message)

    def _ended(self) -> McpError:
        self._errors.join(1)
        said = " ".join(s for s in self._said if s.strip())[-500:]
        return McpError(f"{os.path.basename(self.argv[0])} stopped{': ' + said if said else ' without saying why.'}")

    def _exchange(self, message: dict, timeout: float, talk: Talk, tool: dict | None = None) -> dict:
        box: queue.Queue = queue.Queue(1)
        with self._lock:
            if self._waiting is None:
                box.put(None)
            else:
                self._waiting[message["id"]] = box
        self._write(message)
        try:
            answer = box.get(timeout=timeout)
        except queue.Empty:
            if self._stuck:                             # it doesn't even read: the next call starts it anew
                self._stop(self.proc)
            elif message["method"] != "initialize":       # which may not be cancelled
                self._write({"jsonrpc": "2.0", "method": "notifications/cancelled", "params": {"requestId": message["id"], "reason": "took too long"}})
            raise _TooSlow(f"It took too long to answer (over {timeout:.0f} seconds).") from None
        finally:
            with self._lock:
                if self._waiting is not None:
                    self._waiting.pop(message["id"], None)
        if answer is None:
            raise self._ended()
        return answer

    def _stop(self, proc: subprocess.Popen) -> None:
        """Close its input, which ends a well-made server; then end it and what it started."""
        self._out.put(None)
        try:
            proc.wait(STOP_S)
            return
        except subprocess.TimeoutExpired:
            pass
        if os.name == "nt":
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
        else:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except (OSError, AttributeError):
                pass
        try:
            proc.wait(STOP_S)
        except subprocess.TimeoutExpired:
            logger.warning("A local MCP server (pid %s) didn't stop", proc.pid)

    def close(self) -> None:
        if self.proc is not None:
            self._stop(self.proc)

