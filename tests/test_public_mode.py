"""Public mode: the Vormir that strangers reach at app.vormir.space.

It runs on the owner's own PC, so everything that can touch that PC (code
runs, terminals, Helios/AGY, desktop folders, deploys, connectors, email)
is off, in the tools the model is offered and in the routes alike.
"""
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app as A

PUBLIC = {"VORMIR_PUBLIC": "1", "VORMIR_DESKTOP": ""}
PRIVATE = {"VORMIR_PUBLIC": "", "VORMIR_DESKTOP": ""}


class Switch(unittest.TestCase):
    def test_on_only_when_asked_and_never_in_the_desktop_app(self):
        with patch.dict(os.environ, PUBLIC):
            self.assertTrue(A.public_mode())
        with patch.dict(os.environ, PRIVATE):
            self.assertFalse(A.public_mode())
        with patch.dict(os.environ, {"VORMIR_PUBLIC": "1", "VORMIR_DESKTOP": "1"}):
            self.assertFalse(A.public_mode())
        for word in ("0", "yes", "true", " "):
            with patch.dict(os.environ, {"VORMIR_PUBLIC": word, "VORMIR_DESKTOP": ""}):
                self.assertFalse(A.public_mode(), word)


class Tools(unittest.TestCase):
    def test_no_mode_or_command_offers_a_tool_that_reaches_the_pc(self):
        with patch.dict(os.environ, PUBLIC):
            for mode in A.MODES:
                for command in (None,) + A.WORK_COMMANDS:
                    names = A.turn_tool_names(mode, command)
                    self.assertFalse(names & A.PUBLIC_OFF_TOOLS, (mode, command, names & A.PUBLIC_OFF_TOOLS))

    def test_research_and_writing_tools_stay(self):
        with patch.dict(os.environ, PUBLIC):
            names = A.turn_tool_names("develop")
        for keep in ("web_search", "fetch_url", "make_presentation", "remember", "render_ui"):
            self.assertIn(keep, names)

    def test_the_private_server_keeps_everything(self):
        with patch.dict(os.environ, PRIVATE):
            names = A.turn_tool_names("develop")
        self.assertIn("lab_execute", names)
        self.assertIn("repo_control", names)

    def test_every_tool_named_off_is_a_real_tool(self):
        self.assertLessEqual(A.PUBLIC_OFF_TOOLS, set(A.TOOLS_BY_NAME))

    def test_helios_is_not_there_even_when_agy_is_installed(self):
        with patch("shutil.which", return_value="C:/agy.exe"):
            with patch.dict(os.environ, PUBLIC):
                self.assertIsNone(A.agy_binary())
                self.assertFalse(A.agy_available())
            with patch.dict(os.environ, PRIVATE):
                self.assertTrue(A.agy_available())


class NothingOnItsOwn(unittest.TestCase):
    def test_no_scheduler_doctor_or_reaper(self):
        with patch.dict(os.environ, PUBLIC), patch.object(A, "run_due_tasks") as tasks:
            self.assertIsNone(A.start_scheduler(object()))
        tasks.assert_not_called()

    def test_angel_is_never_there(self):
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_ANGEL="1")):
            self.assertFalse(A.angel_allowed())

    def test_the_owners_github_token_is_never_sent(self):
        sent = {}

        class Res:
            status_code = 200
            headers = {}

            def json(self):
                return {"items": []}

            def raise_for_status(self):
                pass

        def fake_get(url, *a, **kw):
            sent.update(kw.get("headers") or {})
            return Res()
        with patch.dict(os.environ, dict(PUBLIC, GITHUB_TOKEN="ghp_owner")), \
                patch("requests.get", side_effect=fake_get):
            A.github_research("looking", "search_repos", query="flask")
        self.assertNotIn("Authorization", sent)

    def test_decks_get_no_paid_pictures(self):
        import inspect
        self.assertIn("if illustrate and not public_mode()", inspect.getsource(A.make_presentation))

    def test_the_public_daily_limit_is_lower(self):
        self.assertLess(A.PUBLIC_QUERY_PER_DAY, A.QUERY_PER_DAY)


class Routes(unittest.TestCase):
    OFF = ("/api/terminal/status", "/api/device/approve", "/device", "/api/workspace/sessions",
           "/workspace", "/api/agent/runs", "/agent", "/api/me/ssh", "/api/me/ssh-password",
           "/api/chats/1/schedule", "/api/projects",
           "/api/projects/abc/wake", "/api/connectors", "/api/connectors/gmail/connect",
           "/api/github", "/github/connect", "/api/preview/config", "/a/someapp/")

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.app = A.create_app({
            "TESTING": True, "BACKGROUND_THREADS": False, "CSRF_TOKENS": False,
            "SECRET_KEY": "public-test-only", "DATABASE": str(root / "db"),
            "OUTPUTS_DIR": str(root / "out"), "DEPLOYMENTS_DIR": str(root / "deploy"),
            "SANDBOX_DIR": str(root / "sandbox"),
        })
        with self.app.app_context():
            A.init_db()
            A.get_db().execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin)"
                               " VALUES(1,'one@example.org','',1,1)")
            A.get_db().commit()
        self.client = self.app.test_client()
        with self.client.session_transaction() as session:
            session["user_id"] = 1
            session["epoch"] = 0

    def test_routes_that_reach_the_pc_are_not_there(self):
        with patch.dict(os.environ, PUBLIC):
            for path in self.OFF:
                for method in ("get", "post"):
                    res = getattr(self.client, method)(path, json={})
                    self.assertEqual(res.status_code, 404, (method, path))

    def test_only_whole_path_parts_are_matched(self):
        with patch.dict(os.environ, PUBLIC):
            self.assertFalse(A.public_path_off("/agents-guide"))
            self.assertFalse(A.public_path_off("/api/projectsx"))
            self.assertTrue(A.public_path_off("/agent"))
            self.assertTrue(A.public_builder_path("/api/projects/1"))   # builders only (test_public_apps)
            self.assertFalse(A.public_builder_path("/api/projectsx"))

    def test_a_visitors_forwarded_host_is_not_taken(self):
        with patch.dict(os.environ, dict(PUBLIC, TRUST_PROXY="1")):
            app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "x",
                                "DATABASE": self.app.config["DATABASE"]})
            seen = {}

            @app.get("/_host")
            def _host():
                seen["host"] = A.request.host
                return "ok"
            app.test_client().get("/_host", headers={"Host": "app.vormir.space",
                                                     "X-Forwarded-Host": "evil.example"})
        self.assertEqual(seen["host"], "app.vormir.space")

    def test_the_chat_itself_works(self):
        with patch.dict(os.environ, PUBLIC):
            self.assertEqual(self.client.get("/healthz").status_code, 200)
            self.assertEqual(self.client.get("/api/me").status_code, 200)
            self.assertEqual(self.client.get("/api/chats").status_code, 200)
            self.assertEqual(self.client.post("/api/chats", json={}).status_code, 201)

    def test_the_apps_own_address_is_vormir_and_others_are_sites_or_apps(self):
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_DOMAIN="vormir.space")):
            mine = self.client.get("/healthz", headers={"Host": "app.vormir.space"})
            other = self.client.get("/healthz", headers={"Host": "someapp.vormir.space"})
        self.assertEqual(mine.status_code, 200)
        self.assertEqual(other.status_code, 404)      # no site or app of that name

    def test_the_private_server_is_unchanged(self):
        with patch.dict(os.environ, PRIVATE):
            self.assertNotEqual(self.client.get("/api/projects").status_code, 404)


if __name__ == "__main__":
    unittest.main()
