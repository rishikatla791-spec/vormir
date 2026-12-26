"""The firewall around the public Vormir's app containers, on Docker Desktop.

Apps that builders deploy on the public Vormir run in Docker on the owner's
PC, and Docker Desktop lets a container reach that PC (host.docker.internal
leads to every program listening on it, the desktop Vormir included) and the
home network behind it. deploy/sandbox_egress.sh refuses both: run inside
Docker Desktop's Linux VM, its rules let the public server's bridges
(stp-<something>) reach the internet and nothing private.

The rules live in the VM's kernel and vanish whenever Docker Desktop or the
PC restarts, so a small keeper container (restart: always) puts them back
within KEEP_EVERY seconds, also while the public server is not running. The
public server checks them (FirewallCheck) before it offers build tools or
starts a container, and while they are missing every app stays off.

    python deploy/sandbox_firewall.py --ensure   start the keeper, wait for the rules
    python deploy/sandbox_firewall.py --check    exit 0 when the rules are in place
    python deploy/sandbox_firewall.py --remove   stop the keeper and take the rules out
"""
from __future__ import annotations

import hashlib
import sys
import threading
import time
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent / "sandbox_egress.sh"
IMAGE = "alpine:3.20"          # has nsenter (busybox); small, and already used for checks
BRIDGE_PREFIX = "stp"          # the public server's bridges; the desktop Vormir's are stl-
IFACE = BRIDGE_PREFIX + "-+"
CHAIN = "VORMIR-PUBLIC"
DNS_ANYWHERE = "0"             # app containers use public resolvers (app.PUBLIC_SANDBOX_DNS)
KEEP_EVERY = 10                # seconds between the keeper's checks
CHECK_TTL = 15                 # seconds a passed check is trusted
READY_WAIT = 30                # seconds --ensure waits for the first rules
KEEPER_LABEL = "vormir.firewall"


def script_text() -> str:
    return SCRIPT.read_text(encoding="utf-8")


def script_hash() -> str:
    """Names the rules a keeper applies, so a changed script replaces the keeper."""
    return hashlib.sha256(f"{IFACE}|{CHAIN}|{DNS_ANYWHERE}|{script_text()}".encode()).hexdigest()[:16]


def keeper_name(prefix: str) -> str:
    return f"{prefix}-firewall"


RUN_SCRIPT = 'eval "$FIREWALL_SCRIPT"'   # the script arrives in the environment, not as a file


def in_vm(arg: str) -> list[str]:
    """The script, run in the VM's own namespaces (PID 1's), with one argument."""
    return ["nsenter", "-t", "1", "-m", "-n", "--", "sh", "-c", RUN_SCRIPT, "sandbox_egress", arg]


def keeper_loop() -> str:
    """The keeper's whole job: put the rules back whenever they are missing."""
    return (f"while :; do nsenter -t 1 -m -n -- sh -c '{RUN_SCRIPT}' sandbox_egress --ensure"
            f" || echo 'sandbox egress rules could not be applied' >&2; sleep {KEEP_EVERY}; done")


def keeper_environment() -> dict:
    return {"FIREWALL_SCRIPT": script_text(), "SANDBOX_IFACE": IFACE, "SANDBOX_CHAIN": CHAIN,
            "SANDBOX_DNS_ANYWHERE": DNS_ANYWHERE}


def _docker():
    import docker
    return docker.from_env(timeout=30)


def _keeper(client, prefix: str):
    import docker.errors
    try:
        return client.containers.get(keeper_name(prefix))
    except docker.errors.NotFound:
        return None


def check(client, prefix: str) -> bool:
    """Whether every rule is in place right now (asked of the running keeper)."""
    keeper = _keeper(client, prefix)
    if keeper is None or keeper.status != "running":
        return False
    result = keeper.exec_run(in_vm("--check"))
    return result.exit_code == 0


def ensure(client, prefix: str, wait: float = READY_WAIT) -> bool:
    """Start (or replace) the keeper and wait until the rules are in place."""
    want = script_hash()
    keeper = _keeper(client, prefix)
    if keeper is not None and ((keeper.labels or {}).get(KEEPER_LABEL) != want or keeper.status != "running"):
        keeper.remove(force=True)
        keeper = None
    if keeper is None:
        client.containers.run(
            IMAGE, ["sh", "-c", keeper_loop()], name=keeper_name(prefix), detach=True,
            environment=keeper_environment(), labels={"stellar": "firewall", KEEPER_LABEL: want},
            privileged=True, network_mode="host", pid_mode="host",
            restart_policy={"Name": "always"}, mem_limit="32m")
    deadline = time.monotonic() + wait
    while True:
        if check(client, prefix):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(1)


def remove(client, prefix: str) -> None:
    """Stop the server's code and apps, then the keeper, then take the rules out of the VM.

    Apps first: without the rules a running app could reach this PC.
    """
    for c in client.containers.list():
        if (c.name or "").startswith((f"{prefix}-repo-", f"{prefix}-lab-")):
            c.stop(timeout=10)
    keeper = _keeper(client, prefix)
    if keeper is not None:
        keeper.remove(force=True)
    client.containers.run(IMAGE, in_vm("--remove"), remove=True, environment=keeper_environment(),
                          privileged=True, network_mode="host", pid_mode="host")


class FirewallCheck:
    """A callable for app.set_public_apps_check: True while the rules are in place.

    A passed check is trusted for CHECK_TTL seconds, a failed one never, so a
    restart of Docker Desktop turns apps off at the next question.
    """

    def __init__(self, prefix: str, client_factory=_docker, ttl: float = CHECK_TTL):
        self.prefix, self.client_factory, self.ttl = prefix, client_factory, ttl
        self._lock = threading.Lock()
        self._passed_at = None

    def __call__(self) -> bool:
        with self._lock:
            now = time.monotonic()
            if self._passed_at is not None and now - self._passed_at < self.ttl:
                return True
            try:
                ok = check(self.client_factory(), self.prefix)
            except Exception:
                ok = False
            self._passed_at = now if ok else None
            return ok


def main(argv: list[str] | None = None) -> int:
    import argparse
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    what = parser.add_mutually_exclusive_group(required=True)
    for flag in ("--ensure", "--check", "--remove"):
        what.add_argument(flag, action="store_true")
    parser.add_argument("--prefix", default="vormirpublic")
    args = parser.parse_args(argv)
    client = _docker()
    if args.remove:
        remove(client, args.prefix)
        print("firewall keeper stopped and rules removed")
        return 0
    ok = ensure(client, args.prefix) if args.ensure else check(client, args.prefix)
    print("sandbox firewall in place" if ok else "sandbox firewall NOT in place")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
