"""The MCP client (mcp_client.py): both protocol eras, over HTTP and as local processes. The servers are pretend ones on
this PC (mcp_fakes.py), reached through real sockets and pipes.

Run: .venv/Scripts/python -m unittest tests.test_mcp_client
"""
import json
import os
import sys
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import requests

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
import mcp_client as MC  # noqa: E402
import mcp_fakes as F  # noqa: E402


def session():
    s = requests.Session()
    s.trust_env = False
    return s


class Http(unittest.TestCase):
    def fake(self, mode="modern", **options):
        f = F.Fake(mode, **options)
        self.addCleanup(f.close)
        return f

    def server(self, fake, headers=None, token=None):
        s = MC.HttpServer(fake.url, headers or {}, session(), token=lambda: token)
        self.addCleanup(s.close)
        return s

    def tool(self, server, name):
        return next(t for t in server.list_tools() if t["name"] == name)

    def test_a_modern_server_needs_no_handshake(self):
        f = self.fake()
        s = self.server(f)
        s.open()
        self.assertEqual((s.era, s.version, s.info["name"]), ("modern", F.MODERN, "New One"))
        self.assertEqual(MC.render(s.call_tool(self.tool(s, "echo"), {"text": "hi"})).text, "hi")
        self.assertNotIn("initialize", f.methods())

    def test_an_old_server_is_greeted_the_old_way(self):
        f = self.fake("legacy")
        s = self.server(f)
        s.open()
        self.assertEqual((s.era, s.version, s.info["name"]), ("legacy", F.LEGACY, "Old One"))
        self.assertEqual(MC.render(s.call_tool(self.tool(s, "echo"), {"text": "old"})).text, "old")
        self.assertEqual(f.methods()[:3], ["server/discover", "initialize", "notifications/initialized"])
        last = f.requests[-1]
        self.assertEqual(last[2].get("Mcp-Session-Id"), "s1")

    def test_a_lost_session_is_started_again(self):
        f = self.fake("legacy")
        s = self.server(f)
        echo = self.tool(s, "echo")
        f.sessions.clear()
        self.assertEqual(MC.render(s.call_tool(echo, {"text": "again"})).text, "again")

    def test_marked_values_go_into_headers_and_others_are_encoded(self):
        s = self.server(self.fake())
        t = self.tool(s, "by_region")
        for region in ("us-west1", "Hello, 世界", " padded ", "a\r\nX-Evil: 1", "=?base64?literal?="):
            out = MC.render(s.call_tool(t, {"region": region}))
            self.assertIn("region", out.text)
        self.assertEqual(MC.header_value("us-west1"), "us-west1")
        self.assertEqual(MC.header_value("Hello, 世界"), "=?base64?SGVsbG8sIOS4lueVjA==?=")
        self.assertEqual(MC.header_value("=?base64?literal?="), "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=")

    def test_a_tool_with_a_header_mark_that_is_not_allowed_is_left_out(self):
        names = [t["name"] for t in self.server(self.fake()).list_tools()]
        self.assertIn("echo", names)
        self.assertNotIn("bad_header", names)

    def test_every_page_of_tools_is_read(self):
        names = [t["name"] for t in self.server(self.fake(pages=True)).list_tools()]
        self.assertEqual(len(names), len(F.TOOLS) - 1)

    def test_a_tools_own_error_is_an_error(self):
        s = self.server(self.fake())
        out = MC.render(s.call_tool(self.tool(s, "fails"), {}))
        self.assertTrue(out.is_error)
        self.assertIn("the thing broke", out.text)

    def test_a_picture_comes_back_as_a_picture(self):
        s = self.server(self.fake())
        out = MC.render(s.call_tool(self.tool(s, "picture"), {}))
        self.assertEqual(out.images, [{"mime": "image/png", "data": F.PNG}])
        self.assertIn("picture", out.text)

    def test_a_server_that_asks_for_more_says_so(self):
        s = self.server(self.fake())
        out = MC.render(s.call_tool(self.tool(s, "asks"), {}))
        self.assertTrue(out.is_error)
        self.assertIn("Which team?", out.text)

    def test_a_server_that_wants_a_sign_in_is_told_apart(self):
        with self.assertRaises(MC.NeedsSignIn) as caught:
            self.server(self.fake("oauth")).open()
        self.assertEqual(caught.exception.scope, "read write")
        self.assertIn("/.well-known/oauth-protected-resource/mcp", caught.exception.metadata_url)

    def test_the_token_is_sent_only_as_a_header(self):
        f = self.fake("oauth")
        s = self.server(f, token="good-token")
        s.open()
        self.assertEqual(f.requests[0][2]["Authorization"], "Bearer good-token")
        self.assertNotIn("good-token", f.requests[0][1])

    def test_a_redirect_to_another_place_never_gets_the_keys(self):
        other = self.fake()
        f = self.fake(redirect=other.url)
        with self.assertRaises(MC.McpError):
            self.server(f, headers={"X-Api-Key": "secret"}).open()
        self.assertEqual(other.requests, [])

    def test_a_redirect_on_the_same_server_is_followed(self):
        s = self.server(self.fake(redirect="/mcp/"))
        s.open()
        self.assertEqual(s.era, "modern")

    def test_a_slow_answer_is_given_up(self):
        s = self.server(self.fake())
        t = self.tool(s, "slow")
        start = time.monotonic()
        with self.assertRaises(MC.McpError) as caught:
            s.call_tool(t, {}, timeout=0.5)
        self.assertLess(time.monotonic() - start, 2.5)
        self.assertIn("too long", str(caught.exception))

    def test_a_page_that_is_no_mcp_server_says_so(self):
        f = self.fake()
        f.url = f.base + "/nothing"
        with self.assertRaises(MC.McpError) as caught:
            self.server(f).open()
        self.assertIn("404", str(caught.exception))

    def test_an_answer_that_is_too_big_is_refused(self):
        s = self.server(self.fake())
        t = self.tool(s, "echo")
        with patch.object(MC, "MAX_BYTES", 2000), self.assertRaises(MC.McpError) as caught:
            s.call_tool(t, {"text": "x" * 5000})
        self.assertIn("too big", str(caught.exception))


    def test_a_lost_session_told_as_400_is_started_again_too(self):
        f = self.fake("legacy", lost_as_400=True)
        s = self.server(f)
        echo = self.tool(s, "echo")
        f.sessions.clear()
        f.sessions.add("other")
        self.assertEqual(MC.render(s.call_tool(echo, {"text": "again"})).text, "again")

    def test_calls_at_once_survive_a_lost_session(self):
        f = self.fake("legacy")
        s = self.server(f)
        echo = self.tool(s, "echo")
        f.sessions.clear()
        with ThreadPoolExecutor(6) as pool:
            got = list(pool.map(lambda n: MC.render(s.call_tool(echo, {"text": str(n)})).text, range(6)))
        self.assertEqual(got, [str(n) for n in range(6)])

    def test_what_it_spoke_last_time_is_tried_first(self):
        f = self.fake("legacy")
        s = MC.HttpServer(f.url, {}, session(), era="legacy")
        self.addCleanup(s.close)
        s.open()
        self.assertEqual(f.methods()[0], "initialize")
        new = self.fake()                       # it was updated since
        s2 = MC.HttpServer(new.url, {}, session(), era="legacy")
        self.addCleanup(s2.close)
        s2.open()
        self.assertEqual(s2.era, "modern")


class Hostile(unittest.TestCase):
    """A server is someone else's: what it sends can't hold Vormir up."""

    def quick(self, work):
        began = time.monotonic()
        out = work()
        self.assertLess(time.monotonic() - began, 1.5)
        return out

    def test_a_long_challenge(self):
        self.quick(lambda: MC.parse_challenge("a" * 2_000_000))
        self.assertEqual(MC.parse_challenge('Bearer scope="a b", resource_metadata="https://x"'), {"scope": "a b", "resource_metadata": "https://x"})

    def test_a_long_line_in_small_pieces(self):
        got = self.quick(lambda: list(MC.events([b"data: "] + [b"x" * 100] * 40000 + [b"\n\n"])))
        self.assertEqual(len(got[0]), 4_000_000)

    def test_strange_tools(self):
        deep = {"type": "object"}
        for _ in range(5000):
            deep = {"type": "object", "properties": {"a": deep}}
        self.assertIsNone(MC.clean_tool({"name": "deep", "inputSchema": deep}, http=True))
        for must in (5, ["a", 7, "x" * 500], ["k"] * 5000):
            tool = MC.clean_tool({"name": "t", "inputSchema": {"type": "object", "required": must}}, http=False)
            self.assertLessEqual(len(tool["inputSchema"]["required"]), 100)
            self.assertTrue(all(isinstance(k, str) and len(k) < 300 for k in tool["inputSchema"]["required"]))

    def test_a_schema_too_big_to_keep_still_marks_its_headers(self):
        schema = {"type": "object", "required": ["region"], "properties": {"region": {"type": "string", "x-mcp-header": "Region"},
                                                                          "more": {"type": "string", "description": "x" * 20000}}}
        kept = MC.clean_tool({"name": "t", "inputSchema": schema}, http=True)["inputSchema"]
        self.assertLess(len(json.dumps(kept)), 1000)
        self.assertEqual(MC.header_marks(kept), {"Region": ("region",)})


class Addresses(unittest.TestCase):
    def test_only_https_or_this_pc(self):
        MC.check_url("https://mcp.example.com/mcp")
        MC.check_url("http://127.0.0.1:3000/mcp", loopback=True)
        for url, loop in [("http://mcp.example.com/mcp", True), ("http://127.0.0.1/mcp", False), ("file:///etc/passwd", True),
                          ("https://user:pw@mcp.example.com/", True), ("javascript:alert(1)", True), ("https://", True),
                          ("http://127.0.0.1.evil.com/mcp", True)]:
            with self.assertRaises(MC.McpError, msg=url):
                MC.check_url(url, loopback=loop)


class Events(unittest.TestCase):
    def test_a_stream_cut_anywhere_reads_the_same(self):
        raw = ": hi\r\n\r\nevent: message\r\ndata: {\"a\":\r\ndata: \"é\"}\r\n\r\ndata: 2\n\ndata: 3\r\r".encode()
        whole = list(MC.events([raw]))
        self.assertEqual(whole, ['{"a":\n"é"}', "2", "3"])
        for size in (1, 2, 3, 7):
            self.assertEqual(list(MC.events([raw[i:i + size] for i in range(0, len(raw), size)])), whole)


class Local(unittest.TestCase):
    def server(self, mode="modern", env=None):
        s = MC.StdioServer([sys.executable, str(ROOT / "tests" / "mcp_fakes.py"), mode], env or {})
        self.addCleanup(s.close)
        return s

    def test_both_eras(self):
        for mode, name in (("modern", "New One"), ("legacy", "Old Local"), ("noisy", "New One")):
            with self.subTest(mode):
                s = self.server(mode)
                s.open()
                self.assertEqual(s.info["name"], name)
                echo = next(t for t in s.list_tools() if t["name"] == "echo")
                self.assertEqual(MC.render(s.call_tool(echo, {"text": "héllo"})).text, "héllo")

    def test_it_is_not_given_vormirs_own_keys(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "vormir-secret", "FLASK_SECRET_KEY": "vormir-secret"}):
            s = self.server(env={"MY_KEY": "mine"})
            s.open()
            out = MC.render(s.call_tool({"name": "env", "inputSchema": {}}, {})).text
        self.assertIn("MY_KEY", out)
        self.assertNotIn("vormir-secret", out)

    def test_one_that_does_not_start_says_what_it_said(self):
        with self.assertRaises(MC.McpError) as caught:
            self.server("dies").open()
        self.assertIn("not in this registry", str(caught.exception))

    def test_a_command_that_is_not_there(self):
        with self.assertRaises(MC.McpError) as caught:
            MC.StdioServer(["no-such-command-here"], {}).open()
        self.assertIn("no-such-command-here", str(caught.exception))

    def test_one_that_stops_in_the_middle_is_noticed_at_once(self):
        s = self.server()
        s.open()
        start = time.monotonic()
        with self.assertRaises(MC.McpError):
            s.call_tool({"name": "crash", "inputSchema": {}}, {})
        self.assertLess(time.monotonic() - start, 5)
        self.assertFalse(s.alive)

    def test_closing_ends_the_process(self):
        s = self.server()
        s.open()
        proc = s.proc
        s.close()
        self.assertIsNotNone(proc.poll())

    def test_two_answers_at_once_reach_the_right_asker(self):
        from concurrent.futures import ThreadPoolExecutor
        s = self.server()
        s.open()
        with ThreadPoolExecutor(8) as pool:
            got = list(pool.map(lambda n: MC.render(s.call_tool({"name": "echo", "inputSchema": {}}, {"text": str(n)})).text, range(30)))
        self.assertEqual(got, [str(n) for n in range(30)])

    def test_one_that_stops_reading_holds_nobody_up(self):
        s = self.server("deaf")
        echo = next(t for t in s.list_tools() if t["name"] == "echo")
        began = time.monotonic()
        with self.assertRaises(MC.McpError):
            s.call_tool(echo, {"text": "x" * 1_000_000}, timeout=1)
        self.assertLess(time.monotonic() - began, 8)
        self.assertFalse(s.alive)               # so the next call starts it anew

    def test_an_old_one_that_ignores_the_new_question(self):
        s = self.server("silent")
        with patch.object(MC, "PROBE_S", 1):
            s.open()
        self.assertEqual(s.era, "legacy")



if __name__ == "__main__":
    unittest.main()