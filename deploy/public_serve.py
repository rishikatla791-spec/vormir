"""The public Vormir (app.vormir.space), served from the owner's own PC.

    python deploy/public_serve.py                    # the server alone, on 127.0.0.1:5100
    python deploy/public_serve.py --tunnel           # and the Cloudflare tunnel that brings visitors
    python deploy/public_serve.py make-admin EMAIL   # approve an account and make it an admin

It is a separate Vormir from the one the desktop app runs: its own database,
uploads and secret key (in VORMIR_PUBLIC_DATA), and public mode on (see
app.public_mode), so nothing a visitor says can reach this PC: no code runs,
terminals, Helios, deploys, connectors or email. New accounts wait for an
admin's approval before they can chat.

Visitors come through a named Cloudflare tunnel (cloudflared, signed in once
with `cloudflared tunnel login`): Cloudflare's edge -> the tunnel -> this
server on 127.0.0.1. Nothing on the PC's network is opened. Waitress serves it,
because Gunicorn does not run on Windows; one process, many threads, which is
what the in-process Redis (desktop/inproc_redis.py) needs.

Environment (all optional):
  VORMIR_PUBLIC_DATA   data folder              (default ~/.vormir/public)
  VORMIR_PUBLIC_PORT   port on 127.0.0.1        (default 5100)
  VORMIR_PUBLIC_THREADS  request threads        (default 32; each open chat stream holds one)
  VORMIR_TUNNEL        the tunnel's name        (default vormir)
  VORMIR_CLOUDFLARED   path to cloudflared      (default: found on PATH)
"""
from __future__ import annotations

import argparse
import atexit
import os
import secrets
import shutil
import socket
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PORT = 5100
DEFAULT_THREADS = 32
DEFAULT_TUNNEL = "vormir"
CONTAINER_PREFIX = "vormirpublic"   # never the owner's Vormir's containers (its prefix is "stellar")


def public_environment() -> None:
    """The settings that make this the public server. Set before app is imported."""
    os.environ.pop("VORMIR_DESKTOP", None)      # never the desktop app's powers
    os.environ["VORMIR_PUBLIC"] = "1"
    os.environ["TRUST_PROXY"] = "1"             # cloudflared is the only way in; it sends the real address
    os.environ["SESSION_COOKIE_SECURE"] = "1"   # visitors arrive over https at Cloudflare's edge
    # User and chat ids start again at 1 here, so a shared prefix would let this
    # server stop or remove the owner's own lab containers.
    os.environ["VORMIR_CONTAINER_PREFIX"] = CONTAINER_PREFIX


def data_dir() -> Path:
    raw = os.environ.get("VORMIR_PUBLIC_DATA", "").strip()
    return Path(raw).expanduser() if raw else Path.home() / ".vormir" / "public"


def setting_int(name: str, default: int, low: int, high: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        sys.exit(f"public_serve.py: {name} must be a whole number, got {raw!r}")
    if not low <= value <= high:
        sys.exit(f"public_serve.py: {name} must be between {low} and {high}, got {value}")
    return value


def secret_key(data: Path) -> str:
    """A key kept with the data, so sign-ins survive a restart. Never the desktop app's."""
    path = data / "secret.key"
    if not path.exists():
        path.write_text(secrets.token_hex(32), encoding="utf-8")
    return path.read_text(encoding="utf-8").strip()


def app_config(data: Path) -> dict:
    return {
        "SECRET_KEY": secret_key(data),
        "DATABASE": str(data / "vormir.db"),
        "REDIS_URL": "redis://localhost:6379/0",   # not dialled: inproc_redis answers in this process
        "OUTPUTS_DIR": str(data / "out"),
        "DEPLOYMENTS_DIR": str(data / "deploy"),
        "SANDBOX_DIR": str(data / "sandbox"),
        "UPLOADS_DIR": str(data / "uploads"),
        "AGY_WORKSPACES_DIR": str(data / "helios"),
        "BACKGROUND_THREADS": True,
    }


def build_app():
    """The public app. Imports app.py, so call public_environment() first."""
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(ROOT / "desktop"))
    os.chdir(ROOT)
    import inproc_redis

    inproc_redis.install()
    import app as A

    inproc_redis.install_scripts(A)
    if not A.public_mode():
        sys.exit("public_serve.py: public mode did not turn on; refusing to serve")
    data = data_dir()
    data.mkdir(parents=True, exist_ok=True)
    return A, A.create_app(app_config(data))


def port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def cloudflared_binary() -> str:
    explicit = os.environ.get("VORMIR_CLOUDFLARED", "").strip()
    found = explicit if explicit and Path(explicit).exists() else shutil.which("cloudflared")
    if not found:
        sys.exit("public_serve.py: cloudflared is not installed (winget install Cloudflare.cloudflared)")
    return found


def tunnel_command(binary: str, name: str, port: int) -> list[str]:
    """cloudflared, sending everything for the tunnel's names to this server only."""
    return [binary, "tunnel", "--no-autoupdate", "run", "--url", f"http://127.0.0.1:{port}", name]


def start_tunnel(port: int) -> subprocess.Popen:
    name = os.environ.get("VORMIR_TUNNEL", "").strip() or DEFAULT_TUNNEL
    proc = subprocess.Popen(tunnel_command(cloudflared_binary(), name, port))
    atexit.register(stop_child, proc)
    print(f"public_serve.py: tunnel {name!r} started (pid {proc.pid})", flush=True)
    return proc


def stop_child(proc: subprocess.Popen) -> None:
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()


def waitress_options(port: int, threads: int) -> dict:
    """Waitress keeps the forwarded headers for the app's ProxyFix (TRUST_PROXY=1), which
    reads the visitor's address from them: by default Waitress deletes them, and every
    visitor would be 127.0.0.1, sharing one sign-in and sign-up limit. Only cloudflared
    connects to 127.0.0.1, and Cloudflare's edge appends the real address last."""
    return {"host": "127.0.0.1", "port": port, "threads": threads, "channel_timeout": 3600,
            "ident": "Vormir", "clear_untrusted_proxy_headers": False}


def make_admin(email: str) -> int:
    A, flask_app = build_app()
    result = flask_app.test_cli_runner().invoke(A.make_admin_command, [email])
    print(result.output.strip())
    return result.exit_code


def serve(with_tunnel: bool) -> None:
    port = setting_int("VORMIR_PUBLIC_PORT", DEFAULT_PORT, 1025, 65535)
    threads = setting_int("VORMIR_PUBLIC_THREADS", DEFAULT_THREADS, 4, 256)
    if not port_free(port):
        sys.exit(f"public_serve.py: port {port} on 127.0.0.1 is in use (another copy running?)")
    _, flask_app = build_app()
    from waitress import serve as waitress_serve

    if with_tunnel:
        start_tunnel(port)
    print(f"public_serve.py: public Vormir on http://127.0.0.1:{port} (data in {data_dir()})", flush=True)
    waitress_serve(flask_app, **waitress_options(port, threads))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="The public Vormir, served from this PC.")
    parser.add_argument("--tunnel", action="store_true", help="also run the Cloudflare tunnel")
    sub = parser.add_subparsers(dest="command")
    admin = sub.add_parser("make-admin", help="approve an account and make it an admin")
    admin.add_argument("email")
    args = parser.parse_args(argv)
    public_environment()
    if args.command == "make-admin":
        return make_admin(args.email)
    serve(args.tunnel)
    return 0


if __name__ == "__main__":
    sys.exit(main())
