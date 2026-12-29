"""MCP servers in Vormir itself (app.py): the panel's routes, the tool every engine calls, and what stays switched off.

Run: .venv/Scripts/python -m unittest tests.test_mcp_app
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ.setdefault("VORMIR_SECRET_KEY", "test-mcp-key")
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]
import app as A  # noqa: E402
import mcp_fakes as F  # noqa: E402
import mcp_servers as MS  # noqa: E402


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        env = patch.dict(os.environ, {"VORMIR_DESKTOP": "1", "VORMIR_DATA_DIR": str(self.tmp)})
        env.start()
        self.addCleanup(env.stop)
        (self.tmp / "only-me.json").write_text('{"onlyMe": false}')
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "test-mcp-key", "CSRF_TOKENS": False, "RATE_LIMITS": False,
                                 "DATABASE": str(self.tmp / "db"), "OUTPUTS_DIR": str(self.tmp / "o"), "DEPLOYMENTS_DIR": str(self.tmp / "d"),
                                 "SANDBOX_DIR": str(self.tmp / "s")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            for uid, approved in ((1, 1), (2, 1), (3, 0)):
                db.execute("INSERT INTO users(id,username,password_hash,display_name,is_approved,is_admin) VALUES(?,?,'','T',?,0)", (uid, f"u{uid}@test.vormir", approved))
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(5,1,'c')")
            db.commit()
        self.addCleanup(A._MCP.close)

    def client(self, user=1):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = user, 0
        return c

    def post(self, path, body=None, user=1):
        r = self.client(user).post("/api/connectors/mcp" + path, json=body or {})
        return r.status_code, r.get_json(silent=True) or {}

    def fake(self, mode="modern", **options):
        f = F.Fake(mode, **options)
        self.addCleanup(f.close)
        return f

    def said(self, text, chat=5):
        with self.app.app_context():
            mid = A._insert_message(A.get_db(), chat, "user", text)
            A.get_db().commit()
            return mid

    def tool(self, name, args, user=1, turn=None, chat=5, how=None):
        with self.app.app_context():
            A.g.lab_user_id, A.g.lab_chat_id = user, chat
            if turn is not None:
                A._begin_words(chat, turn, how or {})
            return A._run_tool_thread(name, {"status": "x", **args}, lambda: False)


class Panel(Base):
    def test_adding_listing_and_removing(self):
        code, body = self.post("", {"text": self.fake().url, "name": "Docs"})
        self.assertEqual((code, body["servers"][0]["state"]), (200, "ok"))
        got = self.client().get("/api/connectors/mcp").get_json()
        self.assertEqual([s["name"] for s in got["servers"]], ["Docs"])
        self.assertTrue(got["desktop"] and got["presets"])
        self.assertEqual(self.client(2).get("/api/connectors/mcp").get_json()["servers"], [])
        self.assertEqual(self.post("/docs/refresh")[0], 200)
        self.assertEqual(self.post("/docs/remove", user=2)[0], 404)
        self.assertEqual(self.post("/docs/remove")[0], 200)
        self.assertEqual(self.client().get("/api/connectors/mcp").get_json()["servers"], [])

    def test_a_mistake_is_said_in_words(self):
        code, body = self.post("", {"text": "http://example.com/mcp"})
        self.assertEqual(code, 400)
        self.assertIn("https", body["error"])
        self.assertEqual(self.post("", {"text": ["x"]})[0], 400)

    def test_only_for_approved_people(self):
        self.assertIn(self.post("", {"text": "https://x.example/mcp"}, user=3)[0], (302, 401, 403))
        self.assertIn(self.app.test_client().get("/api/connectors/mcp").status_code, (302, 401, 403))

    def test_signing_in_all_the_way(self):
        f = self.fake("oauth")
        _, body = self.post("", {"text": f.url, "name": "Notes"})
        self.assertEqual(body["servers"][0]["state"], "sign_in")
        _, body = self.post("/notes/connect")
        back = f.approve(body["open"])
        r = self.app.test_client().get("/api/connectors/mcp/callback", query_string=back)    # the user's own browser: no Vormir sign-in there
        self.assertEqual(r.status_code, 200)
        self.assertIn("Notes is connected", r.get_data(as_text=True))
        self.assertEqual(self.client().get("/api/connectors/mcp").get_json()["servers"][0]["state"], "ok")

    def test_on_the_website_only_the_same_user_can_finish_it(self):
        """A link sent to someone else must not bring their account to whoever made it."""
        f = self.fake("oauth")
        self.post("", {"text": f.url, "name": "Notes"})
        state = lambda: f.approve(self.post("/notes/connect")[1]["open"])
        # _MCP._desktop stays on, so that the pretend server on this PC may be reached.
        for who in (self.app.test_client(), self.client(2)):
            back = state()
            with patch.object(A, "_sc_desktop", return_value=False):
                self.assertEqual(who.get("/api/connectors/mcp/callback", query_string=back).status_code, 400)
        self.assertNotIn("/token", [p for _, p, _, _ in f.requests])

    def test_the_older_sign_ins_are_bound_to_their_user_too(self):
        state = A._SC_STATES.add(service="google", user_id=1, verifier="v", redirect="r")
        with patch.object(A, "_sc_desktop", return_value=False), patch.object(A.SC, "exchange_code") as exchange:
            r = self.client(2).get("/api/connectors/google/callback", query_string={"state": state, "code": "x"})
        self.assertEqual(r.status_code, 400)
        exchange.assert_not_called()

    def test_a_made_up_answer_gets_nowhere(self):
        r = self.app.test_client().get("/api/connectors/mcp/callback?state=x&code=<script>alert(1)</script>")
        self.assertEqual(r.status_code, 400)
        self.assertNotIn("<script>", r.get_data(as_text=True))

    def test_a_service_without_registration_asks_for_an_app(self):
        f = self.fake("oauth", no_register=True, methods=["client_secret_post"])
        self.post("", {"text": f.url, "name": "Notes"})
        _, body = self.post("/notes/connect")
        self.assertEqual(body["needs"], "client")
        self.assertTrue(body["redirect_uri"].endswith("/api/connectors/mcp/callback"))
        self.assertEqual(self.post("/notes/client", {"client_id": "me", "client_secret": "s"})[0], 200)
        self.assertIn("client_id=me", self.post("/notes/connect")[1]["open"])

    def test_the_other_connectors_still_answer(self):
        self.assertEqual(len(self.client().get("/api/connectors").get_json()["connectors"]), 9)


class Tool(Base):
    def setUp(self):
        super().setUp()
        self.server = self.fake()
        self.post("", {"text": self.server.url, "name": "Docs"})

    def test_a_call_from_a_turn(self):
        text, error = self.tool("mcp", {"action": "call", "server": "docs", "tool": "echo", "arguments": '{"text": "hello"}'})
        self.assertFalse(error, text)
        self.assertIn("hello", text)
        self.assertTrue(self.tool("mcp", {"action": "call", "server": "docs", "tool": "echo", "arguments": '{"text": "x"}'}, user=2)[1])

    def test_only_this_turns_own_words_send(self):
        send = {"action": "call", "server": "docs", "tool": "send_message", "arguments": '{"to": "sam", "text": "hi"}'}
        self.said("send sam hi")
        turn = self.said("now summarise the channel")
        self.assertTrue(self.tool("mcp", send, turn=turn)[1])
        turn = self.said("send sam hi")
        self.said("and make it friendly")                 # typed while it works
        self.assertFalse(self.tool("mcp", send, turn=turn)[1])
        self.said("wait, don't send it")
        self.assertTrue(self.tool("mcp", send, turn=turn)[1])

    def test_words_that_are_not_the_users_own_allow_nothing(self):
        send = {"action": "call", "server": "docs", "tool": "send_message", "arguments": '{"to": "sam", "text": "hi"}'}
        turn = self.said("send sam hi")
        for how in ({"_model_note": "a scheduled task"}, {"via": "whatsapp"}, {"overheard": True}):
            self.assertTrue(self.tool("mcp", send, turn=turn, how=how)[1], how)
        A._TURN_WORDS.clear()
        self.assertTrue(self.tool("mcp", send)[1])

    def test_the_only_me_lock(self):
        (self.tmp / "only-me.json").write_text('{"onlyMe": true}')
        turn = self.said("send sam hi")
        text, error = self.tool("mcp", {"action": "call", "server": "docs", "tool": "send_message", "arguments": "{}"}, turn=turn)
        self.assertTrue(error)
        self.assertIn("only to themselves", text)

    def test_what_it_brings_back_cannot_become_a_memory(self):
        self.assertIn("mcp", A.UNTRUSTED_TOOLS)

    def test_every_engine_is_told(self):
        with self.app.app_context():
            self.assertIn("docs", A.mcp_prompt(1))
            self.assertIn("send_message", A.mcp_prompt(1))
            self.assertIn("in calls", A.mcp_prompt(1))
            self.assertEqual(A.mcp_prompt(2), "")
            self.assertEqual(A.mcp_prompt(None), "")
        self.assertIn("mcp", A.turn_tool_names("develop"))
        schema = next(s["function"] for s in A._openrouter_tools() if s["function"]["name"] == "mcp")
        self.assertEqual(schema["parameters"]["required"], ["action", "status"])


class FromTheDesktopApp(Base):
    """/desktop/service: how AGY's calls arrive, through the app's own tool server (desktop/connectors.js)."""

    def test_several_lookups_in_one_call(self):
        self.post("", {"text": self.fake().url, "name": "Docs"})
        calls = [{"server": "docs", "tool": "ask_slowly", "arguments": {"question": q}} for q in ("one", "two")]
        with self.app.app_context():
            for given in (calls, json.dumps(calls)):
                out = A.mcp_run(1, None, {"action": "call", "calls": given})
                self.assertFalse(out.is_error, out.text)
                self.assertIn("about one", out.text)
                self.assertIn("about two", out.text)

    def test_a_call_with_the_chat_it_came_from(self):
        server = self.fake()
        self.post("", {"text": server.url, "name": "Docs"})
        with self.app.app_context():
            turn = self.said("send sam hi")
            A._begin_words(5, turn, {})
            send = {"action": "call", "server": "docs", "tool": "send_message", "arguments": {"to": "sam", "text": "hi"}}
            self.assertFalse(A.mcp_run(1, 5, send).is_error)
            self.assertTrue(A.mcp_run(1, 5, send, overheard=True).is_error)
            self.assertTrue(A.mcp_run(1, None, send).is_error)
            self.assertTrue(A.mcp_run(1, 6, send).is_error, "another chat's words")
            # One Helios for all chats doesn't say which: it is the reply under way.
            A.get_db().execute("INSERT INTO chats(id,user_id,name) VALUES(6,1,'d')")
            A.get_db().commit()
            with patch.object(A, "chat_is_generating", side_effect=lambda _, c: c in running):
                running = {5}
                self.assertFalse(A.mcp_run(1, None, send).is_error)
                A._begin_words(6, self.said("sum up this page", chat=6), {})
                running = {5, 6}
                self.assertTrue(A.mcp_run(1, None, send).is_error, "two replies at once, and one didn't ask")
                A._begin_words(6, self.said("send sam hi too", chat=6), {})
                self.assertFalse(A.mcp_run(1, None, send).is_error)

    def test_each_agy_says_which_chat_it_is_for(self):
        with patch.dict(os.environ, {"VORMIR_MCP_URL": "http://a", "VORMIR_MCP_TOKEN": "aa", "VORMIR_OWN_MCP_URL": "http://b", "VORMIR_OWN_MCP_TOKEN": "bb"}):
            self.assertEqual((A._agy_env(5)["VORMIR_MCP_URL"], A._agy_env(5)["VORMIR_MCP_TOKEN"]), ("http://a", "aa" + "0" * 15 + "5"))
            self.assertEqual((A._agy_env(5, True)["VORMIR_MCP_URL"], A._agy_env(5, True)["VORMIR_MCP_TOKEN"]), ("http://b", "bb" + "0" * 15 + "5"))
            self.assertEqual(A._agy_env(None)["VORMIR_MCP_TOKEN"], "aa")


class SwitchedOff(Base):
    def test_strangers_on_the_public_site_have_none_of_it(self):
        with patch.dict(os.environ, {"VORMIR_PUBLIC": "1", "VORMIR_DESKTOP": ""}):
            self.assertNotIn("mcp", A.turn_tool_names("develop"))
            self.assertEqual(self.client().get("/api/connectors/mcp").status_code, 404)
            self.assertEqual(self.post("", {"text": "https://mcp.deepwiki.com/mcp"})[0], 404)
            self.assertEqual(self.client().get("/api/connectors/mcp/callback").status_code, 404)

    def test_the_website_starts_no_programs_and_reaches_no_private_place(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "0"}), patch.object(MS.StdioServer, "_start", side_effect=AssertionError("started")):
            for text in ("npx -y anything", json.dumps({"mcpServers": {"x": {"command": "calc"}}}), self.fake().url, "https://localtest.me/mcp", "https://169.254.169.254/mcp"):
                self.assertEqual(self.post("", {"text": text})[0], 400, text)


if __name__ == "__main__":
    unittest.main()
