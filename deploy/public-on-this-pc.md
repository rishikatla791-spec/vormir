# The public Vormir, served from this PC

`app.vormir.space` is a Vormir for other people, served from the owner's own
Windows PC through a Cloudflare Tunnel. No VPS, nothing opened on the home
network. It is online while the PC is on and `deploy/public_serve.py` runs.

```
visitor -> Cloudflare (vormir.space's DNS, https) -> tunnel "vormir"
        -> cloudflared on this PC -> Waitress on 127.0.0.1:5100 -> Vormir, public mode
```

Every name under the domain comes through the same tunnel (one wildcard
record, `*.vormir.space`): `app.vormir.space` is Vormir itself, and every
other name is a static site or a deployed app of that name.

## What a visitor gets

It is its own Vormir: its own database, uploads and secret key in
`~/.vormir/public`, never the desktop app's. New accounts wait for an admin
to approve them. Then there are three levels:

| Who | Can |
|---|---|
| Every approved account | chat, search the web, read pages, make decks and widgets (100 messages a day each), and publish **static sites** at `<name>.vormir.space` |
| Builders (admins, and accounts an admin made builders on the admin page) | also run code and **deploy apps** at `<name>.vormir.space` |
| Nobody | terminals, SSH, Helios (AGY), connectors, GitHub, email, scheduled tasks, paid pictures, ANGEL |

What nobody gets is not offered to the model, is refused if it names it
anyway, and its pages answer 404.

### Static sites

Plain files (HTML, CSS, JavaScript, pictures, fonts), published with the
`static_site` tool and served by Vormir itself: no container, no server of
their own, no code running on this PC (a site's JavaScript runs in its
visitors' browsers). Limits: 5 sites per account, 50 MB a site, 100 MB per
account, 300 files a site, 10 MB a file. The admin page lists every site
and takes any of them down.

Sites share the domain with Vormir. Vormir's sign-in cookie is host-only
(`__Host-`), so a site never sees it, and Vormir refuses form posts and API
calls whose Origin is not its own, so a site cannot act for a signed-in
visitor. A site can still pretend to be something it is not, which is why
only approved accounts publish and the admin page takes sites down.

### Apps

Apps run in Docker on this PC, so they are inside a firewall
(`deploy/sandbox_firewall.py` with `deploy/sandbox_egress.sh`, applied in
Docker Desktop's Linux VM): an app reaches the internet and DNS, and
nothing private: not this PC (no `host.docker.internal`, so not the desktop
Vormir or anything else listening here), not the home network, not other
apps. `tests/test_sandbox_firewall.py` proves it with real containers
(`VORMIR_DOCKER_TESTS=1`).

- A keeper container (`vormirpublic-firewall`, restarts always) puts the
  rules back within 10 seconds after Docker Desktop or the PC restarts,
  also while the public server is off.
- Before build tools are offered or any container starts, the server checks
  the rules are in place. While they are missing, apps are off and the rest
  keeps working.
- Docker never restarts a public app by itself (it would, before the
  firewall is back). The reaper brings apps back after a restart.
- Per builder: 3 apps and 2 code sandboxes at once, 1 GB and 1 CPU each.
  Apps sleep after 90 hours unvisited and wake on the next visit.
- Its own networks (`vormirpublic_net_u<id>`, bridges `stp-u<id>`,
  10.214.0.0/16) and containers (`vormirpublic-*`), never the desktop
  Vormir's.

No Docker, or `VORMIR_PUBLIC_APPS=0`: apps are off, sites still work.

### Later, on a VPS

Two settings, nothing to rebuild:

- `VORMIR_EVERYONE_BUILDS=1`: every approved account builds.
- `VORMIR_APP_DAYS=7` (any number): builders' apps end after that many
  days (admins' never do). An ended app stops and its address says so.

Keep both off on this PC: strangers' code would share its CPU, memory and
disk.

## One-time setup (done 2026-12-26)

1. The domain's nameservers point to Cloudflare (set at the registrar).
2. `winget install Cloudflare.cloudflared`, then `cloudflared tunnel login`
   (authorise the domain in the browser).
3. `cloudflared tunnel create vormir`, then
   `cloudflared tunnel route dns vormir app.vormir.space` and
   `cloudflared tunnel route dns vormir "*.vormir.space"`.
   The tunnel's credentials stay in `~/.cloudflared/`. Never commit them.
4. `pip install -r requirements.txt` (adds Waitress and fakeredis).
5. Docker Desktop, with the `stellar-lab` image built, for apps.

## Running it

From the project folder, with the project's Python:

```
python deploy/public_serve.py --tunnel           # server, tunnel and firewall keeper
python deploy/public_serve.py make-admin EMAIL   # once: approve your account and make it admin
python deploy/sandbox_firewall.py --check        # are the app firewall's rules in place?
python deploy/sandbox_firewall.py --remove       # stop the keeper and take the rules out
```

Sign up at https://app.vormir.space first, then run `make-admin` with that
email. After that, approve accounts and make builders from the admin page.
`https://app.vormir.space/healthz` shows the running commit. The server's
first lines say whether apps are on.

The server does not reload itself. Restart it after pulling new code. The
settings it reads are listed at the top of `deploy/public_serve.py`.

## Limits

- It is offline whenever the PC is off or asleep.
- Free model keys have daily caps that a few active users can use up.
- Moving it to a VPS later changes only where it runs: the same script and
  tunnel, or Gunicorn with real Redis (see `deploy_guide.md`), with
  `deploy/sandbox_egress.sh` as a systemd service instead of the keeper.
