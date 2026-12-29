"""Vormir's local server for the desktop app (desktop/main.js starts it).

The desktop app runs Vormir and Helios on this PC, for the one person who uses
it: an in-process Redis stand-in (fakeredis) instead of a Redis server, its own
database and folders under VORMIR_DATA_DIR, and one local owner account.

The window signs in through /desktop/enter with a token made fresh for each
launch and passed only to the app (DESKTOP_TOKEN). The server listens on
127.0.0.1 only.

Environment:
  VORMIR_DATA_DIR  where the database, uploads and workspaces live (required)
  PORT             the port to listen on (required)
  DESKTOP_TOKEN    the per-launch sign-in token (required)
  VORMIR_DB        database file name inside the data folder (default vormir.db)
  VORMIR_OWNER     the local owner's username (default you@vormir.local)
  VORMIR_MCP_URL   the desktop app's connector server, for Helios (optional)
  VORMIR_MCP_TOKEN its bearer token (optional)
"""
from __future__ import annotations

import hmac
import os
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)
# This server and its one user are the same person on their own PC: chats may
# work in folders of theirs (app.desktop_folder). Never set on a shared server.
os.environ["VORMIR_DESKTOP"] = "1"

import inproc_redis  # noqa: E402

inproc_redis.install()

import app as A  # noqa: E402
import service_connectors as SC  # noqa: E402
import service_tools  # noqa: E402
from flask import abort, jsonify, redirect, request  # noqa: E402

inproc_redis.install_scripts(A)


def _required(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        sys.exit(f"serve.py: {name} is not set")
    return value


def _secret_key(data: Path) -> str:
    """A key kept with the data, so sign-ins survive a restart."""
    path = data / "secret.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


def _ensure_owner(username: str) -> None:
    """The one local account: approved, an admin, answered by Helios."""
    from werkzeug.security import generate_password_hash

    db = A.get_db()
    row = db.execute("SELECT id FROM users WHERE username = ?", (username,)).fetchone()
    if row:
        db.execute("UPDATE users SET is_approved = 1, is_admin = 1 WHERE id = ?", (row["id"],))
    else:
        # Nobody signs in with this password: the window enters with the launch token.
        db.execute(
            "INSERT INTO users(username, password_hash, is_approved, is_admin, email_verified,"
            " preferred_provider) VALUES(?, ?, 1, 1, 1, 'agy')",
            (username, generate_password_hash(secrets.token_urlsafe(32))))
    db.commit()


def build_app():
    data = Path(_required("VORMIR_DATA_DIR"))
    data.mkdir(parents=True, exist_ok=True)
    token = _required("DESKTOP_TOKEN")
    # Helios's process gets this one's environment: the window's way in is not for it.
    os.environ.pop("DESKTOP_TOKEN", None)
    owner = os.environ.get("VORMIR_OWNER", "you@vormir.local").strip() or "you@vormir.local"

    flask_app = A.create_app({
        "SECRET_KEY": _secret_key(data),
        "DATABASE": str(data / os.environ.get("VORMIR_DB", "vormir.db")),
        "REDIS_URL": "redis://localhost:6379/0",   # not dialled: from_url is the fake above
        "OUTPUTS_DIR": str(data / "out"),
        "DEPLOYMENTS_DIR": str(data / "deploy"),
        "SANDBOX_DIR": str(data / "sandbox"),
        "UPLOADS_DIR": str(data / "uploads"),
        "AGY_WORKSPACES_DIR": str(data / "helios"),
        "BACKGROUND_THREADS": True,
    })
    with flask_app.app_context():
        _ensure_owner(owner)
    A.helios_prewarm(flask_app)             # Helios is ready before the first message, not after it

    @flask_app.get("/desktop/enter")
    def desktop_enter():
        """The window's way in: the launch token, compared in constant time."""
        given = request.args.get("token", "")
        if not given or not hmac.compare_digest(given, token):
            abort(403)
        user = A.get_db().execute("SELECT * FROM users WHERE username = ?", (owner,)).fetchone()
        A._start_session(user)
        return redirect("/")

    @flask_app.post("/desktop/service")
    def desktop_service():
        """A service tool call from the app's connector server (desktop/main.js), with the launch token."""
        given = request.headers.get("Authorization", "").encode()
        if not hmac.compare_digest(given, f"Bearer {token}".encode()):
            abort(403)
        body = request.get_json(silent=True)
        body = body if isinstance(body, dict) else {}
        args = body.get("args")
        user = A.get_db().execute("SELECT id FROM users WHERE username = ?", (owner,)).fetchone()
        if body.get("service") == "mcp":
            turn = body.get("turn") if isinstance(body.get("turn"), dict) else {}
            chat = turn.get("chat")
            reply = A.mcp_run(user["id"], chat if type(chat) is int else None, args if isinstance(args, dict) else {},
                              overheard=bool(turn.get("overheard")))
            return jsonify(text=A.redact_secrets(reply.text), error=reply.is_error, images=reply.images)
        try:
            text = service_tools.run(str(body.get("service") or ""), args if isinstance(args, dict) else {},
                                     lambda name: SC.access_token(A._sc_store(), user["id"], name))
        except SC.ConnectorError as exc:
            return jsonify(error=str(exc)), 400
        return jsonify(text=text)

    # The app runs from the project folder: a changed template shows on the next page load.
    flask_app.config["TEMPLATES_AUTO_RELOAD"] = True
    flask_app.jinja_env.auto_reload = True
    return flask_app


if __name__ == "__main__":
    port = int(_required("PORT"))
    flask_app = build_app()
    A.warm_brand_cache()                # Rishi's design studio, for Helios' studio skill
    flask_app.run(host="127.0.0.1", port=port, threaded=True, use_reloader=False)
