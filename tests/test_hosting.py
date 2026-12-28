"""Tests for the user-facing hosting API endpoints (/api/sites, /hosting)."""
import json
import os
import pathlib
import tempfile
import unittest

os.environ.setdefault("VORMIR_SECRET_KEY", "test-hosting-key")
os.environ.setdefault("ADMIN_EMAILS", "admin@test.vormir")

import app as A


class _Base(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        self.app = A.create_app({
            "TESTING": True,
            "BACKGROUND_THREADS": False,
            "SECRET_KEY": "test-hosting-key",
            "CSRF_TOKENS": False,
            "RATE_LIMITS": False,
            "DATABASE": str(self.tmp / "db"),
            "SITES_DIR": str(self.tmp / "sites"),
            "OUTPUTS_DIR": str(self.tmp / "o"),
            "DEPLOYMENTS_DIR": str(self.tmp / "d"),
            "SANDBOX_DIR": str(self.tmp / "s"),
        })
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute(
                "INSERT INTO users(id,username,password_hash,display_name,"
                "is_approved,is_admin) VALUES(1,'user@test.vormir','','Tester',1,0)"
            )
            db.execute(
                "INSERT INTO users(id,username,password_hash,display_name,"
                "is_approved,is_admin) VALUES(2,'other@test.vormir','','Other',1,0)"
            )
            db.execute(
                "INSERT INTO users(id,username,password_hash,display_name,"
                "is_approved,is_admin) VALUES(3,'noapprove@test.vormir','','NoApprove',0,0)"
            )
            db.commit()

    def client(self, user_id=1):
        c = self.app.test_client()
        with c.session_transaction() as s:
            s["user_id"], s["epoch"] = user_id, 0
        return c

    def api(self, client, method, path, body=None):
        fn = getattr(client, method.lower())
        kwargs = {"headers": {"X-CSRF-Token": "tok"}}
        if body is not None:
            kwargs["data"] = json.dumps(body)
            kwargs["content_type"] = "application/json"
        return fn("/api/" + path, **kwargs)


class TestSitesAPI(_Base):
    def test_list_empty(self):
        c = self.client()
        rv = self.api(c, "GET", "sites")
        self.assertEqual(rv.status_code, 200)
        self.assertEqual(rv.get_json(), [])

    def test_create_site(self):
        c = self.client()
        rv = self.api(c, "POST", "sites", {"name": "my-test"})
        self.assertEqual(rv.status_code, 201)
        data = rv.get_json()
        self.assertEqual(data["name"], "my-test")
        self.assertIn("my-test", data["url"])

    def test_create_site_bad_name(self):
        c = self.client()
        rv = self.api(c, "POST", "sites", {"name": "has spaces!"})
        self.assertEqual(rv.status_code, 400)

    def test_create_site_reserved(self):
        c = self.client()
        rv = self.api(c, "POST", "sites", {"name": "admin"})
        self.assertEqual(rv.status_code, 409)

    def test_list_after_create(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "blog"})
        rv = self.api(c, "GET", "sites")
        sites = rv.get_json()
        self.assertEqual(len(sites), 1)
        self.assertEqual(sites[0]["name"], "blog")

    def test_site_detail(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "docs"})
        rv = self.api(c, "GET", "sites/docs")
        self.assertEqual(rv.status_code, 200)
        data = rv.get_json()
        self.assertEqual(data["name"], "docs")
        self.assertIsInstance(data["files"], list)

    def test_site_detail_not_found(self):
        c = self.client()
        rv = self.api(c, "GET", "sites/nope")
        self.assertEqual(rv.status_code, 404)

    def test_write_text_file(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "mysite"})
        rv = self.api(c, "POST", "sites/mysite/write", {
            "path": "index.html",
            "content": "<h1>Hello</h1>",
        })
        self.assertEqual(rv.status_code, 201)
        rv2 = self.api(c, "GET", "sites/mysite")
        files = rv2.get_json()["files"]
        self.assertEqual(len(files), 1)
        self.assertEqual(files[0]["path"], "index.html")

    def test_write_bad_extension(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "mysite"})
        rv = self.api(c, "POST", "sites/mysite/write", {
            "path": "run.exe", "content": "nope",
        })
        self.assertEqual(rv.status_code, 400)

    def test_delete_file(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "mysite"})
        self.api(c, "POST", "sites/mysite/write", {
            "path": "index.html", "content": "<h1>Hi</h1>",
        })
        rv = self.api(c, "DELETE", "sites/mysite/files/index.html")
        self.assertEqual(rv.status_code, 204)
        rv2 = self.api(c, "GET", "sites/mysite")
        self.assertEqual(len(rv2.get_json()["files"]), 0)

    def test_delete_site(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "gone"})
        rv = self.api(c, "DELETE", "sites/gone")
        self.assertEqual(rv.status_code, 204)
        rv2 = self.api(c, "GET", "sites")
        self.assertEqual(rv2.get_json(), [])

    def test_upload_file(self):
        c = self.client()
        self.api(c, "POST", "sites", {"name": "up"})
        from io import BytesIO
        data = {
            "file": (BytesIO(b"body{color:red}"), "style.css"),
            "path": "style.css",
        }
        rv = c.post("/api/sites/up/upload",
                     data=data,
                     content_type="multipart/form-data")
        self.assertEqual(rv.status_code, 201)

    def test_cross_user_isolation(self):
        c1 = self.client(user_id=1)
        self.api(c1, "POST", "sites", {"name": "private"})
        c2 = self.client(user_id=2)
        rv = self.api(c2, "GET", "sites/private")
        self.assertEqual(rv.status_code, 404)
        rv2 = self.api(c2, "DELETE", "sites/private")
        self.assertEqual(rv2.status_code, 404)


class TestHostingPage(_Base):
    def test_redirect_when_logged_out(self):
        c = self.app.test_client()
        rv = c.get("/hosting")
        self.assertEqual(rv.status_code, 302)

    def test_accessible_when_approved(self):
        c = self.client(user_id=1)
        rv = c.get("/hosting")
        self.assertEqual(rv.status_code, 200)
        self.assertIn(b"Hosting", rv.data)

    def test_forbidden_when_not_approved(self):
        c = self.client(user_id=3)
        rv = c.get("/hosting")
        self.assertIn(rv.status_code, (401, 403))


class TestDeployAction(_Base):
    """Test the static_site deploy action (Helios tool)."""

    def _deploy(self, name, source, user_id=1, chat_id=1):
        with self.app.app_context():
            from flask import g
            g.lab_user_id = user_id
            g.lab_chat_id = chat_id
            return A.static_site(
                action="deploy", status="Deploying", name=name, source=source
            )

    def _make_workspace(self, user_id=1, chat_id=1):
        ws = pathlib.Path(self.tmp) / "s" / f"u{user_id}_c{chat_id}"
        ws.mkdir(parents=True, exist_ok=True)
        return ws

    def test_deploy_basic(self):
        ws = self._make_workspace()
        dist = ws / "dist"
        dist.mkdir()
        (dist / "index.html").write_text("<h1>Hi</h1>")
        (dist / "style.css").write_text("body{}")
        result = self._deploy("test-deploy", "dist")
        self.assertNotIsInstance(result, A.ToolFailure)
        self.assertIn("Deployed 2 files", result)
        self.assertIn("test-deploy", result)

    def test_deploy_skips_unknown_types(self):
        ws = self._make_workspace()
        dist = ws / "build"
        dist.mkdir()
        (dist / "index.html").write_text("<h1>Hi</h1>")
        (dist / "data.bin").write_bytes(b"\x00" * 10)
        result = self._deploy("skip-test", "build")
        self.assertNotIsInstance(result, A.ToolFailure)
        self.assertIn("Deployed 1 files", result)

    def test_deploy_empty_folder(self):
        ws = self._make_workspace()
        (ws / "empty").mkdir()
        result = self._deploy("empty-site", "empty")
        self.assertIsInstance(result, A.ToolFailure)

    def test_deploy_no_folder(self):
        self._make_workspace()
        result = self._deploy("no-folder", "nope")
        self.assertIsInstance(result, A.ToolFailure)

    def test_deploy_creates_site(self):
        ws = self._make_workspace()
        dist = ws / "dist"
        dist.mkdir()
        (dist / "index.html").write_text("<h1>New</h1>")
        result = self._deploy("brand-new", "dist")
        self.assertNotIsInstance(result, A.ToolFailure)
        with self.app.app_context():
            db = A.get_db()
            row = db.execute("SELECT * FROM static_sites WHERE name = 'brand-new'").fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row["user_id"], 1)


if __name__ == "__main__":
    unittest.main()
