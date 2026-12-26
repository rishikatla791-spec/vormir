# The public Vormir, served from this PC

`app.vormir.space` is a Vormir for other people, served from the owner's own
Windows PC through a Cloudflare Tunnel. No VPS, nothing opened on the home
network. It is online while the PC is on and `deploy/public_serve.py` runs.

```
visitor -> Cloudflare (vormir.space's DNS, https) -> tunnel "vormir"
        -> cloudflared on this PC -> Waitress on 127.0.0.1:5100 -> Vormir, public mode
```

## What a visitor gets, and what is off

It is its own Vormir: its own database, uploads and secret key in
`~/.vormir/public`, never the desktop app's. New accounts wait for an admin
to approve them. Approved users chat, search the web, read pages, make decks
and widgets, on the owner's free model keys, at most 100 messages a day each.

Public mode (`VORMIR_PUBLIC=1`, `app.public_mode`) switches off everything
that could reach this PC. These are not offered to the model, are refused if
it names them anyway, and their pages answer 404:

- code runs, browser tests, labs and containers
- terminals and SSH
- Helios (AGY), its workspaces and its runs
- deploys and their subdomains
- service connectors and GitHub
- email
- scheduled tasks
- paid pictures
- ANGEL

The scheduler, the container reaper and the doctor do not run either.
`tests/test_public_mode.py` and `tests/test_public_serve.py` check all of it.

## One-time setup (done 2026-12-26)

1. The domain's nameservers point to Cloudflare (set at the registrar).
2. `winget install Cloudflare.cloudflared`, then `cloudflared tunnel login`
   (authorise the domain in the browser).
3. `cloudflared tunnel create vormir`, then
   `cloudflared tunnel route dns vormir app.vormir.space`.
   The tunnel's credentials stay in `~/.cloudflared/`. Never commit them.
4. `pip install -r requirements.txt` (adds Waitress and fakeredis).

## Running it

From the project folder, with the project's Python:

```
python deploy/public_serve.py --tunnel           # server and tunnel together
python deploy/public_serve.py make-admin EMAIL   # once: approve your account and make it admin
```

Sign up at https://app.vormir.space first, then run `make-admin` with that
email. After that, approve other accounts from the admin page.
`https://app.vormir.space/healthz` shows the running commit.

The server does not reload itself. Restart it after pulling new code. The
settings it reads are listed at the top of `deploy/public_serve.py`.

## Limits

- It is offline whenever the PC is off or asleep.
- Free model keys have daily caps that a few active users can use up.
- Moving it to a VPS later changes only where it runs: the same script and
  tunnel, or Gunicorn with real Redis (see `deploy_guide.md`).
