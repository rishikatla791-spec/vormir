"""Apps and static sites on the public Vormir (app.vormir.space, the owner's PC).

Static sites: every approved account, plain files served by Vormir itself.
Apps (code, containers, deploys): admins and builders only, and only while
the firewall around their containers stands (deploy/sandbox_firewall.py).
"""
import http.server
import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch
from wsgiref.util import is_hop_by_hop

import app as A

PUBLIC = {"VORMIR_PUBLIC": "1", "VORMIR_DESKTOP": "", "VORMIR_DOMAIN": "vormir.space",
          "VORMIR_APP_DAYS": "", "VORMIR_EVERYONE_BUILDS": ""}
PRIVATE = {"VORMIR_PUBLIC": "", "VORMIR_DESKTOP": "", "VORMIR_DOMAIN": "vormir.space"}
ADMIN, USER, BUILDER, REVOKED = 1, 2, 3, 4


def apps(on: bool):
    """The firewall check public_serve.py hands the app, answering on or off."""
    return patch.object(A, "_PUBLIC_APPS_CHECK", (lambda: on))


class Base(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.app = A.create_app({
            "TESTING": True, "BACKGROUND_THREADS": False, "CSRF_TOKENS": False,
            "SECRET_KEY": "public-apps-test", "DATABASE": str(self.root / "db"),
            "OUTPUTS_DIR": str(self.root / "out"), "DEPLOYMENTS_DIR": str(self.root / "deploy"),
            "SANDBOX_DIR": str(self.root / "sandbox"), "SITES_DIR": str(self.root / "sites"),
        })
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            for uid, name, approved, admin, builder in (
                    (ADMIN, "owner@example.org", 1, 1, 0), (USER, "user@example.org", 1, 0, 0),
                    (BUILDER, "builder@example.org", 1, 0, 1), (REVOKED, "gone@example.org", 0, 0, 1)):
                db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin,is_builder)"
                           " VALUES(?,?,'',?,?,?)", (uid, name, approved, admin, builder))
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,2,'c'),(2,1,'c'),(3,3,'c')")
            db.commit()

    def client_for(self, uid):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = uid, 0
        return c

    def tool(self, uid, chat, **kw):
        with self.app.test_request_context():
            A.g.lab_user_id, A.g.lab_chat_id = uid, chat
            return A.static_site(status="testing", **kw)

    def visit(self, host, path="/", method="get"):
        """A visitor's request; closed, so Windows lets the test delete the files."""
        res = getattr(self.app.test_client(), method)(path, headers={"Host": host})
        res.get_data()
        res.close()
        return res

    def site_file(self, uid, name, path):
        return self.root / "sites" / f"u{uid}_{name}" / path


class Builders(Base):
    def names(self, uid, on=True, env=None):
        with patch.dict(os.environ, dict(PUBLIC, **(env or {}))), apps(on), self.app.app_context():
            return A.turn_tool_names("develop", None, uid)

    def test_everyone_approved_may_publish_sites_but_only_builders_run_code(self):
        self.assertIn("static_site", self.names(USER))
        self.assertFalse(self.names(USER) & A.BUILD_TOOLS)
        for uid in (ADMIN, BUILDER):
            self.assertLessEqual(A.BUILD_TOOLS, self.names(uid))

    def test_no_one_runs_code_while_the_firewall_is_missing(self):
        for uid in (ADMIN, BUILDER):
            self.assertFalse(self.names(uid, on=False) & A.BUILD_TOOLS)
        with patch.dict(os.environ, PUBLIC), patch.object(A, "_PUBLIC_APPS_CHECK", None), \
                self.app.app_context():
            self.assertFalse(A.turn_tool_names("develop", None, ADMIN) & A.BUILD_TOOLS)

    def test_a_revoked_builder_and_an_unknown_user_build_nothing(self):
        self.assertFalse(self.names(REVOKED) & A.BUILD_TOOLS)
        self.assertFalse(self.names(None) & A.BUILD_TOOLS)

    def test_everyone_builds_is_one_switch(self):
        self.assertLessEqual(A.BUILD_TOOLS, self.names(USER, env={"VORMIR_EVERYONE_BUILDS": "1"}))
        self.assertFalse(self.names(REVOKED, env={"VORMIR_EVERYONE_BUILDS": "1"}) & A.BUILD_TOOLS)

    def test_the_rest_stays_off_for_builders_too(self):
        off = A.PUBLIC_OFF_TOOLS - A.BUILD_TOOLS
        self.assertFalse(self.names(ADMIN) & off)

    def test_the_owners_vormir_keeps_its_tools_and_has_no_site_tool(self):
        with patch.dict(os.environ, PRIVATE), self.app.app_context():
            names = A.turn_tool_names("develop", None, USER)
        self.assertLessEqual(A.BUILD_TOOLS, names)
        self.assertNotIn("static_site", names)

    def test_the_apps_pages_are_for_builders_with_apps_on(self):
        with patch.dict(os.environ, PUBLIC):
            with apps(True):
                self.assertEqual(self.client_for(BUILDER).get("/api/projects").status_code, 200)
                self.assertEqual(self.client_for(USER).get("/api/projects").status_code, 404)
                self.assertEqual(self.app.test_client().get("/a/x/").status_code, 404)
            with apps(False):
                self.assertEqual(self.client_for(ADMIN).get("/api/projects").status_code, 404)

    def test_browser_checks_and_the_owners_brand_kit_are_not_offered(self):
        self.assertNotIn("browser_test", self.names(ADMIN))
        with patch.dict(os.environ, PUBLIC):
            self.assertRaises(A.SandboxOffError, A.run_check, MagicMock(), "t", 80, [], "/")
            with self.app.test_request_context():
                A.g.lab_user_id, A.g.lab_chat_id = BUILDER, 3
                self.assertIn("own identity", A.repo_control(action="brand_kit", status="t"))

    def test_stopping_a_builder_stops_their_apps_for_good(self):
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO repo_history (user_id, process_id, subdomain, status)"
                       " VALUES (?, 'b1', 'bapp', 'running'), (?, 'b2', 'bnap', 'stopped')",
                       (BUILDER, BUILDER))
            db.commit()
        container = MagicMock(labels={"stellar": "repo", "process_id": "b1"})
        container.name = A._container_prefix() + "-repo-b1"
        client = MagicMock()
        client.containers.list.return_value = [container]
        done = threading.Event()
        container.stop.side_effect = lambda **kw: done.set()
        with patch.dict(os.environ, PUBLIC), apps(True), patch.object(A, "_docker", return_value=client):
            res = self.client_for(ADMIN).post(f"/api/admin/users/{BUILDER}/builder", json={"builder": False})
            self.assertEqual(res.status_code, 200)
            self.assertTrue(done.wait(10))
            with self.app.app_context():
                db = A.get_db()
                rows = db.execute("SELECT status, stopped_by FROM repo_history WHERE user_id = ?",
                                  (BUILDER,)).fetchall()
                self.assertEqual({tuple(r) for r in rows}, {("stopped", "user")})
                row = db.execute("SELECT * FROM repo_history WHERE process_id = 'b2'").fetchone()
                self.assertRaises(A.SandboxOffError, A._ensure_project_running, MagicMock(), db, row, "")
            self.assertEqual(self.app.test_client().get("/", headers={"Host": "bnap.vormir.space"})
                             .status_code, 410)

    def test_the_admin_makes_and_unmakes_builders(self):
        admin = self.client_for(ADMIN)
        res = admin.post(f"/api/admin/users/{USER}/builder", json={"builder": True})
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.get_json()["is_builder"])
        self.assertFalse(admin.post(f"/api/admin/users/{USER}/builder", json={"builder": False})
                         .get_json()["is_builder"])
        self.assertEqual(admin.post(f"/api/admin/users/{USER}/builder", json={"builder": "yes"})
                         .status_code, 400)
        self.assertEqual(self.client_for(USER).post(f"/api/admin/users/{USER}/builder",
                                                    json={"builder": True}).status_code, 403)
        with self.app.app_context():
            actions = [r["action"] for r in A.get_db().execute("SELECT action FROM admin_actions")]
        self.assertIn("made a builder", actions)


class Guard(Base):
    def test_containers_start_only_inside_the_firewall(self):
        with patch.dict(os.environ, PUBLIC):
            with patch.object(A, "_PUBLIC_APPS_CHECK", None):
                self.assertRaises(A.SandboxOffError, A.sandbox_guard)
                self.assertRaises(A.SandboxOffError, A._sandbox_container_kwargs)
            with apps(False):
                self.assertRaises(A.SandboxOffError, A.sandbox_guard)
                self.assertRaises(A.SandboxOffError, A._get_or_create_lab, MagicMock(), 1, 1)
            with apps(True):
                A.sandbox_guard()
        with patch.dict(os.environ, PRIVATE), patch.object(A, "_PUBLIC_APPS_CHECK", None):
            A.sandbox_guard()                      # the owner's own Vormir is never stopped

    def test_a_check_that_breaks_counts_as_off(self):
        def broken():
            raise OSError("docker went away")
        with patch.dict(os.environ, PUBLIC), patch.object(A, "_PUBLIC_APPS_CHECK", broken):
            self.assertFalse(A.public_apps_on())

    def test_each_server_has_its_own_networks_and_bridges(self):
        with patch.dict(os.environ, {"VORMIR_CONTAINER_PREFIX": "vormirpublic",
                                     "VORMIR_SANDBOX_BRIDGE_PREFIX": "stp"}):
            self.assertEqual(A._user_network_name(1), "vormirpublic_net_u1")
            self.assertEqual(A._bridge_prefix(), "stp")
        with patch.dict(os.environ, {"VORMIR_CONTAINER_PREFIX": "", "VORMIR_SANDBOX_BRIDGE_PREFIX": ""}):
            self.assertEqual(A._user_network_name(1), "stellar_net_u1")      # unchanged here
            self.assertEqual(A._bridge_prefix(), "stl")
        with patch.dict(os.environ, {"VORMIR_SANDBOX_BRIDGE_PREFIX": "toolongprefix"}):
            self.assertEqual(A._bridge_prefix(), "stl")

    def test_the_public_server_never_falls_back_to_a_network_the_firewall_may_not_cover(self):
        client = MagicMock()
        with patch.dict(os.environ, PUBLIC), \
                patch.object(A, "_ensure_sandbox_network", side_effect=RuntimeError("no")):
            self.assertRaises(RuntimeError, A._user_network, client, 1)

    def test_limits_come_from_the_settings(self):
        env = {"VORMIR_LAB_MEMORY": "1g", "VORMIR_LAB_CPUS": "1", "VORMIR_DEPLOY_MAX_RUNNING": "3",
               "VORMIR_LAB_MAX_RUNNING": "2"}
        with patch.dict(os.environ, dict(PRIVATE, **env)):
            kw = A._sandbox_container_kwargs()
            self.assertEqual((kw["mem_limit"], kw["nano_cpus"]), ("1g", 1_000_000_000))
            self.assertEqual((A._deploy_cap(), A._lab_cap()), (3, 2))
        with patch.dict(os.environ, dict(PRIVATE, VORMIR_LAB_MEMORY="lots", VORMIR_LAB_CPUS="-4")):
            kw = A._sandbox_container_kwargs()
            self.assertEqual(kw["mem_limit"], A.LAB_MEMORY)
            self.assertEqual(kw["nano_cpus"], int(A.LAB_CPUS * 1_000_000_000))

    def test_docker_never_restarts_a_public_app_by_itself(self):
        seen = {}
        client = MagicMock()
        client.containers.run.side_effect = lambda *a, **kw: seen.update(kw)
        with patch.object(A, "_user_network", return_value="net"), apps(True):
            with patch.dict(os.environ, PUBLIC):
                A._start_repo_container(client, 1, "abc", "demo", 5000)
            self.assertEqual(seen["restart_policy"], {"Name": "no"})
            with patch.dict(os.environ, PRIVATE):
                A._start_repo_container(client, 1, "abc", "demo", 5000)
            self.assertEqual(seen["restart_policy"], {"Name": "unless-stopped"})


class Expiry(Base):
    def add_app(self, uid, pid, days_old):
        with self.app.app_context():
            db = A.get_db()
            db.execute("INSERT INTO repo_history (user_id, project_name, process_id, subdomain, status,"
                       " created_at) VALUES (?, ?, ?, ?, 'running', datetime('now', ?))",
                       (uid, pid, pid, pid, f"-{days_old} days"))
            db.commit()

    def expired(self, pid, env):
        with patch.dict(os.environ, dict(PUBLIC, **env)), self.app.app_context():
            return A._app_expired(A.get_db(), pid)

    def test_a_builders_app_ends_after_the_days_set(self):
        self.add_app(BUILDER, "old", 10)
        self.add_app(BUILDER, "new", 1)
        self.add_app(ADMIN, "mine", 10)
        self.assertTrue(self.expired("old", {"VORMIR_APP_DAYS": "7"}))
        self.assertFalse(self.expired("new", {"VORMIR_APP_DAYS": "7"}))
        self.assertFalse(self.expired("mine", {"VORMIR_APP_DAYS": "7"}))   # admins' apps never end
        self.assertFalse(self.expired("old", {"VORMIR_APP_DAYS": ""}))     # no limit set
        self.assertFalse(self.expired("old", {"VORMIR_APP_DAYS": "soon"}))

    def test_an_ended_app_is_not_started_again_and_says_why(self):
        self.add_app(BUILDER, "old", 10)
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_APP_DAYS="7")), apps(True), self.app.app_context():
            db = A.get_db()
            row = db.execute("SELECT * FROM repo_history WHERE process_id = 'old'").fetchone()
            self.assertRaises(A.SandboxOffError, A._ensure_project_running, MagicMock(), db, row, "")
            slept = []
            with patch.object(A, "_sleep_project", side_effect=lambda c, d, r, why: slept.append(why)), \
                    patch.object(A, "_watch_jobs", return_value=0):
                done = A.reap_projects(MagicMock(), MagicMock(), "")
            self.assertEqual((slept, done.get("expired")), (["expired"], 1))
            db.execute("UPDATE repo_history SET status = 'stopped', stopped_by = 'expired'")
            db.commit()
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_APP_DAYS="7")):
            res = self.app.test_client().get("/", headers={"Host": "old.vormir.space"})
        self.assertEqual(res.status_code, 410)


class Scheduler(Base):
    def test_the_public_server_runs_only_the_reaper_and_only_with_apps(self):
        with patch.dict(os.environ, PUBLIC):
            with patch.object(A, "_PUBLIC_APPS_CHECK", None):
                self.assertIsNone(A.start_scheduler(self.app))
            ran = []
            stop = A._SCHEDULER_STOP

            def reaper(app):
                ran.append("reap")
                stop.set()
            with apps(True), patch.object(A, "reap_sandboxes", reaper), \
                    patch.object(A, "run_due_tasks", lambda app: ran.append("tasks")), \
                    patch.object(A, "run_doctor", lambda app: ran.append("doctor")):
                stop.clear()
                try:
                    A.start_scheduler(self.app).join(10)
                finally:
                    stop.clear()
        self.assertEqual(ran, ["reap"])


class Sites(Base):
    def test_publishing_a_site_makes_it_live_at_its_own_address(self):
        with patch.dict(os.environ, PUBLIC):
            out = self.tool(USER, 1, action="write", name="priya", path="index.html",
                            content="<h1>Hello</h1>")
            self.assertIn("https://priya.vormir.space/", out)
            self.tool(USER, 1, action="write", name="priya", path="about.html", content="<p>About</p>")
            self.tool(USER, 1, action="write", name="priya", path="css/site.css", content="h1{color:red}")
            home = self.visit("priya.vormir.space")
            about = self.visit("priya.vormir.space", "/about")
            css = self.visit("priya.vormir.space", "/css/site.css")
        self.assertEqual((home.status_code, home.data), (200, b"<h1>Hello</h1>"))
        self.assertEqual(home.headers["Content-Type"], "text/html; charset=utf-8")   # once
        self.assertEqual(home.headers["X-Content-Type-Options"], "nosniff")
        self.assertNotIn("Set-Cookie", home.headers)
        self.assertNotIn("frame-ancestors", home.headers.get("Content-Security-Policy", ""))
        self.assertEqual(about.data, b"<p>About</p>")
        self.assertEqual(css.headers["Content-Type"], "text/css; charset=utf-8")

    def test_missing_pages_and_wrong_methods(self):
        with patch.dict(os.environ, PUBLIC):
            self.tool(USER, 1, action="write", name="priya", path="index.html", content="home")
            host = "priya.vormir.space"
            self.assertEqual(self.visit(host, "/nope").status_code, 404)
            self.tool(USER, 1, action="write", name="priya", path="404.html", content="lost")
            missing = self.visit(host, "/nope")
            self.assertEqual((missing.status_code, missing.data), (404, b"lost"))
            self.assertEqual(self.visit(host, "/", "post").status_code, 405)
            for sneaky in ("/../db", "/%2e%2e/db", "/.hidden", "/..%2fdb", "/css/../../db"):
                self.assertEqual(self.visit(host, sneaky).status_code, 404, sneaky)

    def test_names_are_checked(self):
        with patch.dict(os.environ, PUBLIC):
            for bad in ("Priya", "-x", "x-", "a" * 41, "app", "www", "xn--pple", "a.b", "", "a_b",
                        "login", "accounts", "secure", "support", "0123456789ab"):
                self.assertIsInstance(self.tool(USER, 1, action="write", name=bad, path="index.html",
                                                content="x"), A.ToolFailure, bad)
            self.tool(USER, 1, action="write", name="taken", path="index.html", content="x")
            self.assertIn("taken", self.tool(BUILDER, 3, action="write", name="taken",
                                             path="index.html", content="x"))
            with self.app.app_context():
                A.get_db().execute("INSERT INTO repo_history (user_id, process_id, subdomain)"
                                   " VALUES (1, 'p1', 'myapp')")
                A.get_db().commit()
                self.assertIn("taken", self.tool(USER, 1, action="write", name="myapp",
                                                 path="index.html", content="x"))
                self.assertTrue(A._subdomain_taken(A.get_db(), "taken", None))   # apps cannot take it

    def test_paths_are_checked(self):
        with patch.dict(os.environ, PUBLIC):
            for bad in ("../x.html", "/abs.html", "a\\b.html", ".env", "x/.git/config", "run.py",
                        "a//b.html", "x.exe", "", "a/" * 9 + "b.html", "con.html", "NUL.css",
                        "com1.js", "lpt9/x.html", "dir./x.html", "a.html:hidden", "c:/x.html"):
                self.assertIsInstance(self.tool(USER, 1, action="write", name="s", path=bad,
                                                content="x"), A.ToolFailure, bad)
            self.assertIsInstance(self.tool(USER, 1, action="write", name="s", path="logo.png",
                                            content="x"), A.ToolFailure)   # pictures come by copy
        self.assertFalse((self.root / "x.html").exists())

    def test_pictures_are_copied_from_the_chats_files_only(self):
        with patch.dict(os.environ, PUBLIC), self.app.app_context():
            out = A._outputs_dir(USER, 1)
            out.mkdir(parents=True, exist_ok=True)
            (out / "logo.png").write_bytes(b"\x89PNG fake")
            (self.root / "secret.png").write_bytes(b"not yours")
        with patch.dict(os.environ, PUBLIC):
            self.assertIn("Live at", self.tool(USER, 1, action="copy", name="s", path="img/logo.png",
                                               file="logo.png"))
            self.assertIsInstance(self.tool(USER, 1, action="copy", name="s", path="x.png",
                                            file="../../secret.png"), A.ToolFailure)
            got = self.visit("s.vormir.space", "/img/logo.png")
        self.assertEqual((got.data, got.mimetype), (b"\x89PNG fake", "image/png"))

    def test_a_network_path_is_refused_before_anything_opens_it(self):
        """On Windows, opening \\\\host\\share makes the PC sign in to that host."""
        opened = []
        real = Path.resolve

        def spy(path, *a, **kw):
            opened.append(str(path))
            return real(path, *a, **kw)
        with patch.dict(os.environ, PUBLIC), patch.object(Path, "resolve", spy):
            for bad in ("\\\\attacker.example\\share\\x.png", "//attacker.example/x.png",
                        "C:/Windows/x.png", "a/../x.png", "x.png:stream", "con.png", "", None):
                self.assertIsInstance(self.tool(USER, 1, action="copy", name="s", path="x.png",
                                                file=bad), A.ToolFailure, bad)
        self.assertFalse([o for o in opened if "attacker" in o or "Windows" in o], opened)
        self.assertTrue(A.chat_file_name_ok("photos/logo (2).png"))

    def test_limits(self):
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_SITES_PER_USER="2")):
            self.tool(USER, 1, action="write", name="one", path="index.html", content="x")
            self.tool(USER, 1, action="write", name="two", path="index.html", content="x")
            self.assertIn("most allowed", self.tool(USER, 1, action="write", name="three",
                                                    path="index.html", content="x"))
            with patch.object(A, "SITE_FILE_MAX", 10):
                self.assertIsInstance(self.tool(USER, 1, action="write", name="one", path="big.html",
                                                content="x" * 11), A.ToolFailure)
            with patch.object(A, "SITE_MAX_FILES", 2):
                self.tool(USER, 1, action="write", name="one", path="b.html", content="x")
                self.assertIn("most allowed", self.tool(USER, 1, action="write", name="one",
                                                        path="c.html", content="x"))
        with patch.dict(os.environ, dict(PUBLIC, VORMIR_SITES_MB_PER_USER="1")):
            self.assertIn("together", self.tool(USER, 1, action="write", name="two", path="big.js",
                                                content="x" * (1024 * 1024)))

    def test_remove_list_and_delete(self):
        with patch.dict(os.environ, PUBLIC):
            self.tool(USER, 1, action="write", name="s", path="index.html", content="x")
            self.tool(USER, 1, action="write", name="s", path="old.html", content="x")
            self.assertIn("Removed", self.tool(USER, 1, action="remove", name="s", path="old.html"))
            self.assertNotIn("old.html", self.tool(USER, 1, action="list", name="s"))
            self.assertIn("s.vormir.space", self.tool(USER, 1, action="list"))
            self.assertIsInstance(self.tool(BUILDER, 3, action="delete", name="s"), A.ToolFailure)
            self.assertIn("down", self.tool(USER, 1, action="delete", name="s"))
            self.assertFalse(self.site_file(USER, "s", "index.html").exists())
            self.assertEqual(self.visit("s.vormir.space").status_code, 404)

    def test_a_revoked_owners_site_is_not_served(self):
        with patch.dict(os.environ, PUBLIC):
            self.tool(USER, 1, action="write", name="s", path="index.html", content="x")
            with self.app.app_context():
                A.get_db().execute("UPDATE users SET is_approved = 0 WHERE id = ?", (USER,))
                A.get_db().commit()
            self.assertEqual(self.visit("s.vormir.space").status_code, 403)

    def test_the_admin_sees_and_takes_down_sites(self):
        with patch.dict(os.environ, PUBLIC):
            self.tool(USER, 1, action="write", name="phish", path="index.html", content="x")
            admin = self.client_for(ADMIN)
            listed = admin.get("/api/admin/sites").get_json()
            self.assertEqual([(s["name"], s["owner"]) for s in listed], [("phish", "user@example.org")])
            self.assertEqual(self.client_for(USER).delete("/api/admin/sites/phish").status_code, 403)
            self.assertEqual(admin.delete("/api/admin/sites/phish").status_code, 204)
            self.assertEqual(admin.delete("/api/admin/sites/phish").status_code, 404)
            self.assertFalse(self.site_file(USER, "phish", "index.html").exists())

    def test_an_accounts_sites_go_with_it(self):
        with patch.dict(os.environ, PUBLIC):
            self.tool(USER, 1, action="write", name="s", path="index.html", content="x")
            with self.app.app_context(), patch.object(A, "_docker", side_effect=RuntimeError("off")):
                A._remove_user_files(USER)
        self.assertFalse(self.site_file(USER, "s", "index.html").exists())


class Proxy(Base):
    def test_an_apps_hop_by_hop_headers_are_not_passed_on(self):
        """Waitress refuses them (PEP 3333); Node and others send Keep-Alive and Connection."""
        class Upstream(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):
                body = b"from the app"
                self.send_response(200)
                for k, v in (("Content-Length", str(len(body))), ("Connection", "keep-alive"),
                             ("Keep-Alive", "timeout=5"), ("X-App", "yes"),
                             ("Clear-Site-Data", '"cookies"')):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *a):
                pass
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        with self.app.app_context():
            A.get_db().execute("INSERT INTO repo_history (user_id, process_id, subdomain, status, host_port)"
                               " VALUES (3, 'p1', 'demo', 'running', ?)", (server.server_port,))
            A.get_db().commit()
        slot = MagicMock()
        slot.return_value.take.return_value = True
        with patch.dict(os.environ, PUBLIC), apps(True), \
                patch.object(A, "_deployment_route", return_value=server.server_port), \
                patch.object(A, "_ProxySlot", slot), patch.object(A, "_project_touch"):
            res = self.app.test_client().get("/", headers={"Host": "demo.vormir.space"})
            body = res.get_data()
        self.assertEqual((res.status_code, body, res.headers["X-App"]), (200, b"from the app", "yes"))
        self.assertEqual([h for h in res.headers.keys() if is_hop_by_hop(h)], [])
        self.assertNotIn("Clear-Site-Data", res.headers)   # would sign visitors out of Vormir


if __name__ == "__main__":
    unittest.main()
