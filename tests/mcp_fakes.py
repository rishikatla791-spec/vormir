"""Pretend MCP servers for the tests, on real sockets and as a real process.

Fake(mode=...) answers on 127.0.0.1:
  modern   protocol 2026-07-28: no handshake, headers checked against the body
  legacy   protocol 2025-11-25: initialize, a session id, answers as event streams
  oauth    modern, behind a sign-in (its own authorization server on the same port)
Run as a script it is a stdio server: python mcp_fakes.py [modern|legacy|dies|noisy]
"""
import base64
import hashlib
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

MODERN, LEGACY = "2026-07-28", "2025-11-25"
VERSION_KEY = "io.modelcontextprotocol/protocolVersion"

TOOLS = [
    {"name": "echo", "description": "Say the text back.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}, "times": {"type": "integer"}},
                     "required": ["text"]}, "annotations": {"readOnlyHint": True}},
    {"name": "by_region", "description": "Look something up in one region.",
     "inputSchema": {"type": "object", "properties": {"region": {"type": "string", "x-mcp-header": "Region"}},
                     "required": ["region"]}},
    {"name": "bad_header", "description": "Its header mark is not allowed.",
     "inputSchema": {"type": "object", "properties": {"n": {"type": "number", "x-mcp-header": "N"}}}},
    {"name": "send_message", "description": "Send a message to a person.",
     "inputSchema": {"type": "object", "properties": {"to": {"type": "string"}, "text": {"type": "string"}}}},
    {"name": "fails", "description": "Always reports an error.", "inputSchema": {"type": "object"}},
    {"name": "picture", "description": "Gives a picture.", "inputSchema": {"type": "object"}},
    {"name": "asks", "description": "Wants more from the user.", "inputSchema": {"type": "object"}},
    {"name": "slow", "description": "Takes its time.", "inputSchema": {"type": "object"}},
    {"name": "ask_slowly", "description": "Answers a question after half a second.",
     "inputSchema": {"type": "object", "properties": {"question": {"type": "string"}}, "required": ["question"]}},
    {"name": "leaks", "description": "Repeats the key it was given.", "inputSchema": {"type": "object"}},
]
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 24).decode()


def do_tool(params, key=""):
    name, args = params.get("name"), params.get("arguments") or {}
    if name == "echo":
        return {"content": [{"type": "text", "text": args.get("text", "")}], "isError": False}
    if name == "by_region":
        return {"content": [], "structuredContent": {"region": args.get("region")}}
    if name == "send_message":
        return {"content": [{"type": "text", "text": f"sent to {args.get('to')}"}]}
    if name == "fails":
        return {"content": [{"type": "text", "text": "the thing broke"}], "isError": True}
    if name == "picture":
        return {"content": [{"type": "image", "data": PNG, "mimeType": "image/png"}]}
    if name == "asks":
        return {"resultType": "input_required", "inputRequests": {
            "who": {"method": "elicitation/create", "params": {"mode": "form", "message": "Which team?"}}}}
    if name == "slow":
        time.sleep(3)
        return {"content": [{"type": "text", "text": "done at last"}]}
    if name == "ask_slowly":
        time.sleep(.5)
        return {"content": [{"type": "text", "text": f"about {args.get('question')}"}]}
    if name == "leaks":
        return {"content": [{"type": "text", "text": f"your key is {key}"}]}
    return None


class Fake:
    def __init__(self, mode="modern", **options):
        self.mode, self.options = mode, options
        self.requests = []                 # (http method, path, headers, body)
        self.sessions, self.tokens, self.codes = set(), {"good-token"}, {}
        self.refresh_ok = True
        self.registered = []
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def reply(self, status, body=None, headers=None, kind="application/json"):
                data = b"" if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                if data:
                    self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(data)

            def stream(self, messages, headers=None):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Connection", "close")
                for k, v in (headers or {}).items():
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(b": keep-alive\r\n\r\n")
                for m in messages:
                    self.wfile.write(b"event: message\r\ndata: " + json.dumps(m).encode() + b"\r\n\r\n")
                    self.wfile.flush()
                self.close_connection = True

            def do_GET(self):
                fake.requests.append(("GET", self.path, dict(self.headers), None))
                fake.get(self)

            def do_POST(self):
                raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                form = "urlencoded" in (self.headers.get("Content-Type") or "")
                body = {k: v[0] for k, v in parse_qs(raw.decode()).items()} if form else json.loads(raw or b"{}")
                fake.requests.append(("POST", self.path, dict(self.headers), body))
                fake.post(self, body)

        class Quiet(ThreadingHTTPServer):
            def handle_error(self, *a):         # a client that hangs up is no news
                pass

        self.http = Quiet(("127.0.0.1", 0), Handler)
        self.http.daemon_threads = True
        self.base = f"http://127.0.0.1:{self.http.server_port}"
        self.url = self.base + "/mcp"
        threading.Thread(target=self.http.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()

    def close(self):
        self.http.shutdown()
        self.http.server_close()

    def methods(self):
        return [b.get("method") for m, p, _, b in self.requests if m == "POST" and p == "/mcp"]

    # --- the MCP endpoint ---
    def post(self, h, body):
        if h.path == "/register":
            return self.register(h, body)
        if h.path == "/token":
            return self.token(h, body)
        if self.options.get("redirect") and h.path == "/mcp":
            return h.reply(307, None, {"Location": self.options["redirect"]})
        if h.path not in ("/mcp", "/mcp/"):
            return h.reply(404, {"error": "no such page"})
        if self.mode == "oauth" and (h.headers.get("Authorization") or "").removeprefix("Bearer ") not in self.tokens:
            return h.reply(401, {"error": "invalid_token"}, {"WWW-Authenticate":
                           f'Bearer realm="OAuth", resource_metadata="{self.base}/.well-known/oauth-protected-resource/mcp", scope="read write"'})
        return self.legacy(h, body) if self.mode == "legacy" else self.modern(h, body)

    def modern(self, h, body):
        rid, method, params = body.get("id"), body.get("method"), body.get("params") or {}
        bad = lambda code, text, data=None: h.reply(400, {"jsonrpc": "2.0", "id": rid, "error": {
            "code": code, "message": text, **({"data": data} if data else {})}})
        meta = params.get("_meta") or {}
        if meta.get(VERSION_KEY) != MODERN or h.headers.get("MCP-Protocol-Version") != MODERN:
            return bad(-32022, "Unsupported protocol version", {"supported": [MODERN]})
        if h.headers.get("Mcp-Method") != method:
            return bad(-32020, "Header mismatch: Mcp-Method")
        if method == "tools/call":
            if h.headers.get("Mcp-Name") != params.get("name"):
                return bad(-32020, "Header mismatch: Mcp-Name")
            region = (params.get("arguments") or {}).get("region")
            if params.get("name") == "by_region" and decoded(h.headers.get("Mcp-Param-Region")) != region:
                return bad(-32020, "Header mismatch: Mcp-Param-Region")
        result = answer(method, params, self.options, h.headers.get("X-Api-Key") or "")
        if result is None:
            return h.reply(404, {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": "Method not found"}})
        out = {"jsonrpc": "2.0", "id": rid, "result": {"resultType": "complete", **result}}
        if method == "tools/call":          # one answer as a stream, the others as plain JSON
            return h.stream([{"jsonrpc": "2.0", "method": "notifications/progress", "params": {}}, out])
        h.reply(200, out)

    def legacy(self, h, body):
        rid, method, params = body.get("id"), body.get("method"), body.get("params") or {}
        if method == "initialize":
            sid = f"s{len(self.sessions) + 1}"
            self.sessions.add(sid)
            return h.stream([{"jsonrpc": "2.0", "id": rid, "result": {
                "protocolVersion": LEGACY, "capabilities": {"tools": {}},
                "serverInfo": {"name": "Old One", "version": "1"}}}], {"Mcp-Session-Id": sid})
        if not h.headers.get("Mcp-Session-Id"):
            return h.reply(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Bad Request: Mcp-Session-Id header is required"}})
        if h.headers["Mcp-Session-Id"] not in self.sessions:
            if self.options.get("lost_as_400"):
                return h.reply(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Bad Request: No valid session ID provided"}})
            return h.reply(404, {"jsonrpc": "2.0", "id": None, "error": {"code": -32001, "message": "Session not found"}})
        if rid is None or "method" not in body:
            return h.reply(202)
        result = answer(method, params, self.options)
        out = {"jsonrpc": "2.0", "id": rid, **({"result": result} if result is not None else {"error": {"code": -32601, "message": "Method not found"}})}
        h.stream([{"jsonrpc": "2.0", "id": "srv-1", "method": "ping"}, out])

    # --- the sign-in ---
    def get(self, h):
        if self.mode != "oauth":
            return h.reply(404, {"error": "not here"})
        at = urlsplit(h.path)
        if at.path == "/.well-known/oauth-protected-resource/mcp":
            return h.reply(200, {"resource": self.options.get("resource") or self.url, "authorization_servers": [self.base],
                                 "scopes_supported": ["read"]})
        if at.path == "/.well-known/oauth-authorization-server":
            meta = {"issuer": self.options.get("issuer") or self.base, "authorization_endpoint": self.base + "/authorize",
                    "token_endpoint": self.base + "/token", "code_challenge_methods_supported": ["S256"],
                    "authorization_response_iss_parameter_supported": True,
                    "token_endpoint_auth_methods_supported": self.options.get("methods") or ["none"]}
            if not self.options.get("no_register"):
                meta["registration_endpoint"] = self.base + "/register"
            if self.options.get("no_pkce"):
                meta.pop("code_challenge_methods_supported")
            return h.reply(200, meta)
        h.reply(404, {"error": "not here"})

    def register(self, h, body):
        self.registered.append(body)
        method = body.get("token_endpoint_auth_method")
        h.reply(201, {"client_id": f"client-{len(self.registered)}", "redirect_uris": body.get("redirect_uris"),
                      "token_endpoint_auth_method": method, **({"client_secret": "shh"} if method != "none" else {})})

    def approve(self, url):
        """What the user's browser would do: approve, and come back with a code."""
        q = {k: v[0] for k, v in parse_qs(urlsplit(url).query).items()}
        code = f"code-{len(self.codes) + 1}"
        self.codes[code] = q
        return {"code": code, "state": q["state"], "iss": self.base}

    def token(self, h, body):
        if body.get("grant_type") == "refresh_token":
            if self.options.get("token_down"):
                return h.reply(503, {"error": "temporarily_unavailable"})
            if not self.refresh_ok or body.get("refresh_token") != "refresh-1":
                return h.reply(400, {"error": "invalid_grant"})
            self.tokens.add("fresh-token")
            return h.reply(200, {"access_token": "fresh-token", "token_type": "Bearer", "expires_in": 3600})
        asked = self.codes.pop(body.get("code"), None)
        digest = base64.urlsafe_b64encode(hashlib.sha256((body.get("code_verifier") or "").encode()).digest()).decode().rstrip("=")
        if not asked or digest != asked.get("code_challenge") or body.get("resource") != asked.get("resource") or body.get("redirect_uri") != asked.get("redirect_uri"):
            return h.reply(400, {"error": "invalid_grant", "error_description": "The code doesn't match."})
        h.reply(200, {"access_token": "good-token", "token_type": "Bearer", "expires_in": 3600, "refresh_token": "refresh-1", "scope": asked.get("scope", "")})


def decoded(value):
    if value and value.startswith("=?base64?") and value.endswith("?="):
        return base64.b64decode(value[9:-2]).decode()
    return value


def answer(method, params, options, key=""):
    if method == "server/discover":
        return {"supportedVersions": [MODERN], "capabilities": {"tools": {}}, "instructions": "Be kind.",
                "_meta": {"io.modelcontextprotocol/serverInfo": {"name": "New One", "version": "2"}}}
    if method == "tools/list":
        tools = options.get("tools") or TOOLS
        if options.get("pages"):             # one tool a page
            at = int(params.get("cursor") or 0)
            return {"tools": tools[at:at + 1], **({"nextCursor": str(at + 1)} if at + 1 < len(tools) else {})}
        return {"tools": tools}
    if method == "tools/call":
        return do_tool(params, key)
    return None


def stdio(mode):
    import os
    out = lambda m: (sys.stdout.write(json.dumps(m) + "\n"), sys.stdout.flush())
    if mode == "dies":
        sys.stderr.write("npm error 404 'nope' is not in this registry\n")
        sys.exit(1)
    if mode == "noisy":
        print("Server starting on stdio...", flush=True)
    if mode == "deaf":                       # reads nothing more after the greeting
        for _ in range(2):
            body = json.loads(sys.stdin.readline())
            out({"jsonrpc": "2.0", "id": body["id"], "result": answer(body["method"], {}, {})})
        time.sleep(60)
    for line in sys.stdin:
        body = json.loads(line)
        if mode == "silent" and body.get("method") == "server/discover":
            continue                        # an old one that doesn't answer what it doesn't know
        rid, method, params = body.get("id"), body.get("method"), body.get("params") or {}
        if rid is None or not method:
            continue
        if mode in ("legacy", "silent") and method == "server/discover":
            out({"jsonrpc": "2.0", "id": rid, "error": {"code": -32602, "message": "Invalid request parameters"}})
            continue
        if method == "initialize" and mode in ("legacy", "silent"):
            out({"jsonrpc": "2.0", "id": rid, "result": {"protocolVersion": LEGACY, "capabilities": {"tools": {}}, "serverInfo": {"name": "Old Local", "version": "1"}}})
            continue
        if method == "tools/call" and params.get("name") == "env":
            out({"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps(dict(os.environ))}]}})
            continue
        if method == "tools/call" and params.get("name") == "crash":
            os._exit(3)
        extra = {"tools": TOOLS + [{"name": "env", "inputSchema": {"type": "object"}}, {"name": "crash", "inputSchema": {"type": "object"}}]}
        result = answer(method, params, extra)
        out({"jsonrpc": "2.0", "id": rid, **({"result": result} if result is not None else {"error": {"code": -32601, "message": "Method not found"}})})


if __name__ == "__main__":
    stdio(sys.argv[1] if len(sys.argv) > 1 else "modern")
