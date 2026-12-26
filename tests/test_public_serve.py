"""deploy/public_serve.py: the public Vormir's own server on this PC."""
import importlib.util
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "deploy" / "public_serve.py"
_spec = importlib.util.spec_from_file_location("public_serve", SCRIPT)
PS = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(PS)


class Settings(unittest.TestCase):
    def test_public_environment_never_carries_the_desktop_switch(self):
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "1"}):
            PS.public_environment()
            self.assertNotIn("VORMIR_DESKTOP", os.environ)
            self.assertEqual(os.environ["VORMIR_PUBLIC"], "1")
            self.assertEqual(os.environ["TRUST_PROXY"], "1")
            self.assertEqual(os.environ["SESSION_COOKIE_SECURE"], "1")
            self.assertEqual(os.environ["VORMIR_CONTAINER_PREFIX"], "vormirpublic")

    def test_waitress_keeps_the_visitors_address_for_proxyfix(self):
        """Through real Waitress and ProxyFix, as the app is served: two visitors, two addresses."""
        import threading
        from waitress.server import create_server
        from werkzeug.middleware.proxy_fix import ProxyFix

        def echo(environ, start):
            start("200 OK", [("Content-Type", "text/plain")])
            return [(environ["REMOTE_ADDR"] + " " + environ["wsgi.url_scheme"]).encode()]
        opts = PS.waitress_options(_free_port(), 4)
        self.assertFalse(opts["clear_untrusted_proxy_headers"])
        server = create_server(ProxyFix(echo, x_for=1, x_proto=1), **opts)
        threading.Thread(target=server.run, daemon=True).start()
        try:
            seen = []
            for ip in ("203.0.113.7", "198.51.100.9"):
                req = urllib.request.Request(f"http://127.0.0.1:{opts['port']}/", headers={
                    "X-Forwarded-For": f"10.0.0.1, {ip}", "X-Forwarded-Proto": "https"})
                with urllib.request.urlopen(req, timeout=10) as res:
                    seen.append(res.read().decode())
        finally:
            server.close()
        self.assertEqual(seen, ["203.0.113.7 https", "198.51.100.9 https"])

    def test_data_folder_default_and_override(self):
        with patch.dict(os.environ, {"VORMIR_PUBLIC_DATA": ""}):
            self.assertEqual(PS.data_dir(), Path.home() / ".vormir" / "public")
        with patch.dict(os.environ, {"VORMIR_PUBLIC_DATA": "~/elsewhere"}):
            self.assertEqual(PS.data_dir(), Path.home() / "elsewhere")

    def test_numbers_are_checked(self):
        with patch.dict(os.environ, {"X": ""}):
            self.assertEqual(PS.setting_int("X", 5100, 1025, 65535), 5100)
        with patch.dict(os.environ, {"X": "6000"}):
            self.assertEqual(PS.setting_int("X", 5100, 1025, 65535), 6000)
        for bad in ("abc", "80", "70000", "1.5"):
            with patch.dict(os.environ, {"X": bad}), self.assertRaises(SystemExit):
                PS.setting_int("X", 5100, 1025, 65535)

    def test_the_secret_key_is_kept_and_not_shared(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            first = PS.secret_key(Path(a))
            self.assertEqual(PS.secret_key(Path(a)), first)
            self.assertNotEqual(PS.secret_key(Path(b)), first)
            self.assertEqual(len(first), 64)

    def test_every_folder_is_inside_the_data_folder(self):
        with tempfile.TemporaryDirectory() as d:
            config = PS.app_config(Path(d))
        for key, value in config.items():
            if key.endswith(("_DIR", "DATABASE")):
                self.assertTrue(str(value).startswith(d), key)

    def test_the_tunnel_sends_everything_to_this_server_only(self):
        cmd = PS.tunnel_command("cloudflared", "vormir", 5100)
        self.assertEqual(cmd, ["cloudflared", "tunnel", "--no-autoupdate", "run",
                               "--url", "http://127.0.0.1:5100", "vormir"])

    def test_a_missing_cloudflared_is_a_clear_stop(self):
        with patch.dict(os.environ, {"VORMIR_CLOUDFLARED": ""}), patch("shutil.which", return_value=None):
            with self.assertRaises(SystemExit) as stop:
                PS.cloudflared_binary()
        self.assertIn("winget install Cloudflare.cloudflared", str(stop.exception))

    def test_a_port_in_use_is_seen(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen()
            self.assertFalse(PS.port_free(s.getsockname()[1]))


class Streams(unittest.TestCase):
    def test_a_chat_stream_goes_through_real_waitress(self):
        """Waitress refuses hop-by-hop headers (PEP 3333): a Connection header broke every chat."""
        import threading
        from wsgiref.util import is_hop_by_hop
        from flask import Flask, Response
        from waitress.server import create_server
        import app as A

        self.assertEqual([h for h in A.sse_headers() if is_hop_by_hop(h)], [])
        self.assertNotIn('"Connection":', Path(A.__file__).read_text(encoding="utf-8"))
        flask_app = Flask("stream-check")

        @flask_app.get("/s")
        def s():
            def events():
                yield 'data: {"type": "token"}\n\n'
                yield 'data: {"type": "done"}\n\n'
            return Response(events(), headers=A.sse_headers())
        opts = PS.waitress_options(_free_port(), 4)
        server = create_server(flask_app, **opts)
        threading.Thread(target=server.run, daemon=True).start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{opts['port']}/s", timeout=10) as res:
                body, kind = res.read().decode(), res.headers["Content-Type"]
        finally:
            server.close()
        self.assertEqual(kind, "text/event-stream")
        self.assertIn('"done"', body)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _get(url: str):
    try:
        with urllib.request.urlopen(url, timeout=10) as res:
            return res.status, res.read().decode("utf-8", "replace"), res.headers
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode("utf-8", "replace"), err.headers


class RealServer(unittest.TestCase):
    """The script itself, started as visitors' requests will reach it."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.port = _free_port()
        env = dict(os.environ, VORMIR_PUBLIC_DATA=cls.tmp.name, VORMIR_PUBLIC_PORT=str(cls.port),
                   VORMIR_DESKTOP="1", PYTHONIOENCODING="utf-8")
        cls.proc = subprocess.Popen([sys.executable, str(SCRIPT)], env=env, cwd=str(ROOT),
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        cls.base = f"http://127.0.0.1:{cls.port}"
        deadline = time.time() + 120
        while time.time() < deadline:
            if cls.proc.poll() is not None:
                raise RuntimeError(cls.proc.stdout.read().decode("utf-8", "replace")[-3000:])
            try:
                if _get(cls.base + "/healthz")[0] == 200:
                    return
            except OSError:
                pass
            time.sleep(0.5)
        cls.proc.kill()
        raise RuntimeError("public_serve.py did not answer within 120 s")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
        cls.proc.stdout.close()
        cls.tmp.cleanup()

    def test_it_answers_and_keeps_its_own_data(self):
        status, body, _ = _get(self.base + "/healthz")
        self.assertEqual(status, 200)
        self.assertIn("commit", json.loads(body))
        self.assertTrue((Path(self.tmp.name) / "vormir.db").exists())
        self.assertTrue((Path(self.tmp.name) / "secret.key").exists())

    def test_sign_in_and_sign_up_pages_are_there(self):
        self.assertEqual(_get(self.base + "/auth/login")[0], 200)
        self.assertEqual(_get(self.base + "/auth/register")[0], 200)

    def test_what_reaches_this_pc_is_not_there(self):
        for path in ("/api/terminal/status", "/api/projects", "/workspace", "/agent", "/github/connect"):
            self.assertEqual(_get(self.base + path)[0], 404, path)

    def test_the_session_cookie_is_https_only(self):
        _, _, headers = _get(self.base + "/auth/login")
        cookies = " ".join(headers.get_all("Set-Cookie") or [])
        if cookies:
            self.assertIn("Secure", cookies)


if __name__ == "__main__":
    unittest.main()
