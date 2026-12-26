"""The firewall around the public Vormir's app containers (deploy/sandbox_firewall.py).

The unit tests need nothing. FirewallInDocker runs the real thing in Docker
Desktop's VM, with its own test names, and only when asked:
VORMIR_DOCKER_TESTS=1 (it starts containers and needs the internet).
"""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "deploy"))
import sandbox_firewall as F  # noqa: E402
import public_serve as PS  # noqa: E402


def keeper(status="running", label=None, exit_code=0):
    c = MagicMock()
    c.status = status
    c.labels = {F.KEEPER_LABEL: label or F.script_hash()}
    c.exec_run.return_value = MagicMock(exit_code=exit_code)
    return c


def client_with(container):
    import docker.errors
    client = MagicMock()
    if container is None:
        client.containers.get.side_effect = docker.errors.NotFound("none")
    else:
        client.containers.get.return_value = container
    return client


class Commands(unittest.TestCase):
    def test_the_script_runs_in_the_vms_own_namespaces_from_the_environment(self):
        cmd = F.in_vm("--check")
        self.assertEqual(cmd[:6], ["nsenter", "-t", "1", "-m", "-n", "--"])
        self.assertEqual(cmd[-4:], ["-c", 'eval "$FIREWALL_SCRIPT"', "sandbox_egress", "--check"])
        env = F.keeper_environment()
        self.assertEqual((env["SANDBOX_IFACE"], env["SANDBOX_CHAIN"]), ("stp-+", "VORMIR-PUBLIC"))
        self.assertIn("check_rules", env["FIREWALL_SCRIPT"])
        # Apps ask public resolvers, so DNS to the router or this PC stays shut too.
        self.assertEqual(env["SANDBOX_DNS_ANYWHERE"], "0")
        self.assertIn('DNS_ANYWHERE="${SANDBOX_DNS_ANYWHERE:-1}"', env["FIREWALL_SCRIPT"])

    def test_taking_the_firewall_down_stops_the_apps_first(self):
        import app as A
        self.assertEqual(A.PUBLIC_SANDBOX_DNS, ("1.1.1.1", "8.8.8.8"))
        order = []
        app = MagicMock()
        app.name = "vormirpublic-repo-abc"
        app.stop.side_effect = lambda **kw: order.append("app")
        other = MagicMock()
        other.name = "stellar-repo-abc"                         # the owner's Vormir: left alone
        client = client_with(keeper())
        client.containers.list.return_value = [app, other]
        client.containers.get.return_value.remove.side_effect = lambda **kw: order.append("keeper")
        with patch.object(F, "_keeper", side_effect=lambda c, p: order.append("keeper") or None):
            F.remove(client, "vormirpublic")
        self.assertEqual(order[:2], ["app", "keeper"])
        other.stop.assert_not_called()

    def test_the_keeper_puts_the_rules_back_forever(self):
        loop = F.keeper_loop()
        self.assertTrue(loop.startswith("while :; do nsenter"))
        self.assertIn("--ensure", loop)
        self.assertIn(f"sleep {F.KEEP_EVERY}", loop)

    def test_the_public_bridges_are_the_ones_the_firewall_matches(self):
        self.assertEqual(F.IFACE, F.BRIDGE_PREFIX + "-+")
        self.assertNotEqual(F.BRIDGE_PREFIX, "stl")            # the owner's Vormir keeps its own

    def test_the_script_blocks_every_private_range_and_is_plain_sh(self):
        text = F.script_text()
        self.assertTrue(text.startswith("#!/bin/sh"))
        self.assertNotIn("pipefail", text)                     # not in POSIX sh (Docker's VM has no bash)
        self.assertNotIn("BLOCKED=(", text)
        for net in ("10.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16",
                    "100.64.0.0/10"):
            self.assertIn(net, text)
        self.assertNotIn("\r", text)


class Check(unittest.TestCase):
    def test_only_a_running_keeper_that_finds_every_rule_passes(self):
        self.assertTrue(F.check(client_with(keeper()), "p"))
        self.assertFalse(F.check(client_with(keeper(exit_code=1)), "p"))
        self.assertFalse(F.check(client_with(keeper(status="exited")), "p"))
        self.assertFalse(F.check(client_with(None), "p"))

    def test_a_keeper_with_old_rules_is_replaced(self):
        old = keeper(label="stale")
        client = client_with(old)
        with patch.object(F, "check", return_value=True):
            self.assertTrue(F.ensure(client, "p", wait=0))
        old.remove.assert_called_once_with(force=True)
        kw = client.containers.run.call_args.kwargs
        self.assertEqual((kw["name"], kw["restart_policy"], kw["privileged"]),
                         ("p-firewall", {"Name": "always"}, True))
        self.assertEqual(kw["labels"][F.KEEPER_LABEL], F.script_hash())

    def test_a_current_keeper_is_kept(self):
        current = keeper()
        client = client_with(current)
        with patch.object(F, "check", return_value=True):
            F.ensure(client, "p", wait=0)
        current.remove.assert_not_called()
        client.containers.run.assert_not_called()

    def test_ensure_gives_up_when_the_rules_never_take_hold(self):
        with patch.object(F, "check", return_value=False), patch.object(F.time, "sleep"):
            self.assertFalse(F.ensure(client_with(keeper()), "p", wait=0))

    def test_a_pass_is_trusted_briefly_and_a_failure_never(self):
        answers = [True, False, True]
        calls = []

        def fake_check(client, prefix):
            calls.append(prefix)
            return answers[len(calls) - 1]
        clock = [100.0]
        with patch.object(F, "check", fake_check), patch.object(F.time, "monotonic", lambda: clock[0]):
            fc = F.FirewallCheck("p", client_factory=MagicMock, ttl=15)
            self.assertTrue(fc())
            self.assertTrue(fc())            # cached
            clock[0] += 16
            self.assertFalse(fc())           # asked again: gone
            self.assertTrue(fc())            # a failure is not cached
        self.assertEqual(len(calls), 3)

    def test_docker_going_away_is_a_failure(self):
        def no_docker():
            raise OSError("pipe closed")
        self.assertFalse(F.FirewallCheck("p", client_factory=no_docker)())


class Launcher(unittest.TestCase):
    def test_the_public_server_has_its_own_bridges_addresses_and_smaller_limits(self):
        with patch.dict(os.environ, {"VORMIR_LAB_MEMORY": "", "VORMIR_DEPLOY_MAX_RUNNING": "",
                                     "VORMIR_PUBLIC_DOMAIN": ""}, clear=False):
            for key in ("VORMIR_LAB_MEMORY", "VORMIR_DEPLOY_MAX_RUNNING"):
                os.environ.pop(key)
            PS.public_environment()
            self.assertEqual(os.environ["VORMIR_SANDBOX_BRIDGE_PREFIX"], "stp")
            self.assertEqual(os.environ["VORMIR_SANDBOX_POOL"], "10.214.0.0/16")
            self.assertEqual(os.environ["VORMIR_DOMAIN"], "vormir.space")
            self.assertEqual(os.environ["VORMIR_LAB_MEMORY"], "1g")
            self.assertEqual(os.environ["VORMIR_DEPLOY_MAX_RUNNING"], "3")
        with patch.dict(os.environ, {"VORMIR_DEPLOY_MAX_RUNNING": "1"}):
            PS.public_environment()
            self.assertEqual(os.environ["VORMIR_DEPLOY_MAX_RUNNING"], "1")   # the owner's choice stays

    def test_apps_stay_off_when_asked_or_without_docker_or_firewall(self):
        A = MagicMock()
        with patch.dict(os.environ, {"VORMIR_PUBLIC_APPS": "0"}):
            self.assertFalse(PS.start_apps(A))
        with patch.dict(os.environ, {"VORMIR_PUBLIC_APPS": "1"}):
            with patch.object(F, "_docker", side_effect=OSError("no docker")):
                self.assertFalse(PS.start_apps(A))
            with patch.object(F, "_docker"), patch.object(F, "ensure", return_value=False):
                self.assertFalse(PS.start_apps(A))
            A.set_public_apps_check.assert_not_called()
            with patch.object(F, "_docker"), patch.object(F, "ensure", return_value=True):
                self.assertTrue(PS.start_apps(A))
        check = A.set_public_apps_check.call_args.args[0]
        self.assertIsInstance(check, F.FirewallCheck)
        self.assertEqual(check.prefix, PS.CONTAINER_PREFIX)


@unittest.skipUnless(os.environ.get("VORMIR_DOCKER_TESTS") == "1", "set VORMIR_DOCKER_TESTS=1 (uses Docker)")
class FirewallInDocker(unittest.TestCase):
    """The rules really keep a container off this PC and its network, and the keeper restores them."""
    PREFIX = "vormirfwtest"

    def setUp(self):
        self.client = F._docker()
        self.addCleanup(F.remove, self.client, self.PREFIX)
        self.assertTrue(F.ensure(self.client, self.PREFIX))

    def run_once(self, command, **kw) -> str:
        c = self.client.containers.run(F.IMAGE, command, detach=True, **kw)
        try:
            c.wait(timeout=120)
            return c.logs(stdout=True, stderr=False).decode()
        finally:
            c.remove(force=True)

    def rules_in_place(self) -> bool:
        """Asked of a container of its own, so a paused keeper cannot answer."""
        out = self.run_once(["sh", "-c", f"nsenter -t 1 -m -n -- sh -c '{F.RUN_SCRIPT}' sandbox_egress"
                             " --check && echo yes || echo no"],
                            environment=F.keeper_environment(), privileged=True,
                            network_mode="host", pid_mode="host")
        answer = out.strip().splitlines()[-1]
        self.assertIn(answer, ("yes", "no"), out)
        return answer == "yes"

    def probe(self, bridge: str, targets: list[str]) -> list[str]:
        net = self.client.networks.create(f"{self.PREFIX}_{bridge}", driver="bridge", options={
            "com.docker.network.bridge.name": bridge, "com.docker.network.bridge.enable_icc": "false"})
        try:
            # dns:<ip> asks that resolver directly; anything else is fetched.
            script = ('for u in "$@"; do case "$u" in'
                      ' dns:*) timeout 6 nslookup example.com "${u#dns:}" >/dev/null 2>&1 ;;'
                      ' *) wget -q -T 5 -O /dev/null "$u" 2>/dev/null ;; esac'
                      ' && echo open || echo shut; done')
            # Set up as the public server sets up app containers.
            return self.run_once(["sh", "-c", script, "probe", *targets], network=net.name,
                                 dns=["1.1.1.1", "8.8.8.8"],
                                 sysctls={"net.ipv6.conf.all.disable_ipv6": "1"}).split()
        finally:
            net.remove()

    def test_internet_yes_this_pc_and_home_network_no(self):
        import http.server
        import threading
        # A program on this PC, listening on loopback only, like the desktop Vormir.
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), http.server.SimpleHTTPRequestHandler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.shutdown)
        # By address: app containers ask public resolvers, which do not know host.docker.internal,
        # but code that knows Docker Desktop's address could still use it.
        found = self.run_once(["sh", "-c", "nslookup host.docker.internal | awk '/^Address: [0-9.]+$/{print $2}'"])
        pc = found.split()[0]
        targets = ["https://example.com", "dns:1.1.1.1",
                   f"http://{pc}:{server.server_port}/",
                   "http://192.168.1.1/", "http://169.254.169.254/", "dns:192.168.1.1"]
        unprotected = self.probe("zzfwtest", targets)       # a bridge the rules do not match
        protected = self.probe("stp-fwtest", targets)
        self.assertEqual(unprotected[2], "open")             # without the rules this PC is reachable
        self.assertEqual(protected[:2], ["open"] * 2)        # with them, the internet and DNS still are
        self.assertEqual(protected[2:], ["shut"] * 4)

    def test_the_keeper_restores_rules_taken_out(self):
        self.assertTrue(self.rules_in_place())
        keeper = self.client.containers.get(F.keeper_name(self.PREFIX))
        keeper.pause()
        try:
            self.run_once(F.in_vm("--remove"), environment=F.keeper_environment(), privileged=True,
                          network_mode="host", pid_mode="host")
            self.assertFalse(self.rules_in_place())
        finally:
            keeper.unpause()
        self.assertTrue(F.ensure(self.client, self.PREFIX, wait=F.KEEP_EVERY * 3))
        self.assertTrue(self.rules_in_place())

if __name__ == "__main__":
    unittest.main()
