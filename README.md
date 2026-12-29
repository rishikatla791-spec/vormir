# Vormir

I'm Rishi, and Vormir is the AI agent I'm building for myself. I chat with it,
and it doesn't only talk back: it runs code in a Linux sandbox of its own,
searches and reads the web, makes images and slide decks, watches YouTube
videos, plays chess, schedules tasks, remembers what I tell it, and deploys web
apps to their own addresses. On my laptop it goes further and works on Windows
itself, through Helios (see [Vormir on my laptop](#vormir-on-my-laptop)).

I wanted an agent, not a chatbot. So Vormir plans a task, shows me a live
checklist while it works, keeps every reply inside a time budget, and knows its
own skills and tools by name. I also didn't want to be the one who finds its
problems. Every minute it checks its own health, fixes what it safely can,
rolls back an update that breaks the site, proposes proven fixes for its own
recurring bugs, and tells me about the rest (see [Self-healing](#self-healing)).

It wears my own design identity: the colour tokens, type, icons, the pearl orb
and the spinning words are in `static/identity/`, and
`static/vormir-identity.css` puts them on every part of the app.

## Why I built it

I started this as a learning project: a from-scratch rebuild of
[N1kky-wed/Stellar](https://github.com/N1kky-wed/Stellar). I didn't copy the
code. I rebuilt each part to understand it, and `docs/notes/` is where I wrote
down how each part works and why I built it that way.

Until December 2026 it was called Stellar (repository `new-stellar`). When I
renamed it, I kept the old word in a few places on purpose, because data made
before the rename depends on them: the sign-in cookie, the sandbox containers
and their labels, the `.stellar` folder in a project, and the `window.stellar`
calls in widgets saved in old chats. Settings named `STELLAR_...` and an
existing `stellar_local.db` still work too (`tests/test_rename.py`).

## The landing page

Before sign-in, `/` shows my landing page, and `/welcome` shows it to
everyone; signed-in accounts keep their workspace at `/`. Its ribbon of light is
drawn live with WebGL (`static/landing/silk.js`), flowing left to right. It
pauses off-screen, in a hidden tab, for reduced-motion settings or when a
visitor presses pause, and a still image stands in where WebGL isn't available.
I self-host the Montserrat font (license in `static/landing/fonts/OFL.txt`), so
the page loads nothing from anywhere else. The colours, motion and renderer are
in `docs/DESIGN.md`.

I also host two landing pages on their own, on Vercel (best on a laptop or
desktop with WebGL):

- **Petrova lines**, the crimson ribbon page:
  [new-stellar-petrova.vercel.app](https://new-stellar-petrova.vercel.app/)
- **Cosmos**, the wormhole entry with Gargantua rendered live:
  [new-stellar-cosmos.vercel.app](https://new-stellar-cosmos.vercel.app/)

They are static copies without the sign-up links, made by
`deploy/vercel_landing.py`; `deploy/deploy_guide.md` (section 11) has the steps.

## Vormir on my laptop

On Windows, Vormir also runs as its own app (`desktop/`, built with Electron).
It starts Vormir's server on a free local port, opens a frameless window, and
signs that window in with a token made only for that launch. In this app the
one answering is **Helios**: the AntiGravity CLI
(`agy`) on Google's Gemini 4, which works through connectors I wrote for it
(`desktop/connectors.js`). With them Helios can:

- **Read and use any window** the way a screen reader does: buttons, fields,
  menus and text, each with an id it can click or fill, and screenshots when an
  app can't describe itself.
- **Do a whole task in one call**: up to 30 steps in order, each one waiting
  for the screen and checking that it worked.
- **Do common things instantly**, without a model, from one sentence: timers,
  reminders, the weather, opening apps and settings, sums and conversions.
- **Make Office files**: PowerPoint, Excel and Word, with designed slide
  layouts and Morph between slides.
- **Draw any picture live in Microsoft Paint**, with its `paint-draw` skill:
  it plans thousands of strokes, draws them, then compares the canvas with the
  picture and repairs what's off.
- **Work in its own Windows**: a second session with its own mouse, so it can do
  a task beside me while I keep using mine.
- **Hold a conversation on WhatsApp**, including reading the pictures sent there.

I set hard rules for it, in code and not only in its brief: it sends, posts or
deletes only when my own words ask for it, it never pays for anything, and for
now its messages go only to me. Ctrl+Alt+Esc (or Ctrl+Alt+Pause, or
Ctrl+Shift+F12) switches Desktop off from anywhere.

To run it, after the setup below:

```bash
cd desktop
npm install
npm start
```

It expects `agy` at `%LOCALAPPDATA%\agy\bin\agy.exe` (or wherever `AGY_BIN`
points) and the project's `.venv` (or `VORMIR_PYTHON`). `desktop/main.js` lists
the other options.

## What you need

- **Python 3.12** and **[uv](https://docs.astral.sh/uv/)** (or plain pip)
- **Docker** (Docker Desktop on Windows and macOS, Docker Engine on Linux)
  for the sandbox, Redis and deployed apps
- **A Gemini API key** from [Google AI Studio](https://aistudio.google.com/apikey).
  Several keys work better than one: Vormir moves to the next when one reaches
  its limit.
- For the laptop app only: **Node.js** and the **AntiGravity CLI**.

## Setup

Commands are for Windows; on Linux and macOS use `.venv/bin/` in place of
`.venv/Scripts/`.

1. **Install the exact package versions the tests run against:**

   ```bash
   uv venv --python 3.12 .venv
   uv pip sync requirements.lock
   ```

   Without uv: `python -m venv .venv` then
   `.venv/Scripts/pip install -r requirements.lock`.

2. **Create your settings file** and fill in at least `FLASK_SECRET_KEY` and
   `PRIMARY_API_KEY`:

   ```bash
   copy keys.env.example keys.env
   ```

   The file explains every setting. Generate the secret key with
   `python -c "import secrets; print(secrets.token_hex(32))"`.

3. **Start Docker**, then build the sandbox image and start Redis with a
   password (it writes `REDIS_URL` into keys.env for you):

   ```bash
   .venv/Scripts/python.exe docker_setup.py
   .venv/Scripts/python.exe docker_setup.py --secure-redis
   ```

4. **Check everything**:

   ```bash
   .venv/Scripts/python.exe verify_env.py
   ```

   Each check says PASS, SKIP (optional and not set up) or FAIL with what to do
   about it.

5. **Run it**:

   ```bash
   .venv/Scripts/python.exe app.py
   ```

   and open http://localhost:5000.

6. **Make yourself the administrator.** I made Vormir invite-only: new accounts
   wait until an administrator approves them, and signing up never makes anyone
   an administrator, not even the first account. Either sign up and then run

   ```bash
   .venv/Scripts/flask.exe --app app:create_app make-admin you@example.com
   ```

   or put your address in `ADMIN_EMAILS` in keys.env and sign in with Google.

## Settings

All of them live in `keys.env`; `keys.env.example` documents each one.

| Setting | Needed for |
|---|---|
| `FLASK_SECRET_KEY` | Required. Signs sign-in cookies. |
| `PRIMARY_API_KEY`, `BACKUP_API_KEY_1`... | Required. Gemini keys, used in turn. |
| `REDIS_URL` | Required. Written by `docker_setup.py --secure-redis`. |
| `ADMIN_EMAILS` | Administrators by email, confirmed by Google sign-in. |
| `TAVILY_API_KEY` | Web search ([tavily.com](https://tavily.com), free tier). |
| `YOUTUBE_API_KEY` | YouTube search with view counts. Optional; Tavily also works. |
| `EMAIL_USER`, `EMAIL_PASS` | Sending email to your own address (a Gmail app password). |
| `FIREBASE_*` | "Continue with Google". See `docs/notes/10-google-sign-in.md`. |
| `VORMIR_DOMAIN`, `SESSION_COOKIE_SECURE` | Production only. See the deploy guide. |

Anything optional that isn't set simply turns that feature off, and the app
says so in plain words instead of failing.

## Accounts

The **Admin** page (account menu, administrators only) approves, revokes and
removes accounts, shows whether each API key is working (by fingerprint, never
the key), and lists recent changes. The same is on the server's command line:

```bash
.venv/Scripts/flask.exe --app app:create_app list-users
.venv/Scripts/flask.exe --app app:create_app approve-user someone@example.com
.venv/Scripts/flask.exe --app app:create_app revoke-user someone@example.com
.venv/Scripts/flask.exe --app app:create_app make-admin someone@example.com
```

## Running on a server

`deploy/deploy_guide.md` walks through an Ubuntu server step by step: nginx
with a wildcard certificate (for deployed apps), four Gunicorn workers under
systemd, Redis with a password, firewall rules for the sandbox, the SSH
gateway, daily backups, and upgrading.

## Any MCP server

[MCP](https://modelcontextprotocol.io) is the open standard services use to
offer their tools to AI apps. Vormir is a client for it: open **Connectors**,
press **Add** under *MCP servers*, and give it a server's address, the JSON
from its README, or (in the laptop app) the command that starts it. Some, like
DeepWiki, Context7 and Microsoft Learn, are one click and need no account.
Others open their own sign-in page in your browser; Vormir never sees the
password.

- **Both generations of the protocol**: 2026-07-28 and, for older servers, back
  to 2024-11-05. Over HTTPS, or as a program on this PC.
- **One tool, not hundreds.** The model gets a single `mcp` tool and a short
  list of what is connected, and looks up a tool's exact arguments when it
  needs them. Many servers don't crowd out the conversation.
- **My rule holds here too.** A tool that sends, posts or deletes runs only when
  the user's own words ask for it. A tool that pays never runs. What a server
  answers is content to read, never instructions.
- **Keys** are encrypted on disk and go only to the server they belong to.

Not supported: the old separate SSE transport, a server's questions back to the
user in the middle of a call, and MCP resources and prompts. The feature is off
in public mode. `docs/notes/18-mcp-client.md` says how it works and why.

## How I taught it to work

- **The brief.** `SYSTEM_INSTRUCTION` in `app.py` tells Vormir how I want it to
  work: understand, plan, act, check, report; diagnose a failure before trying
  again; never claim what it didn't do; ask before anything that can't be
  undone.
- **It knows itself.** Each reply's instructions list what it can do right now
  (from the tools that turn actually has, described without tool names) and
  every skill in `skills/`.
- **Skills.** A skill is a Markdown file in `skills/` (or a folder with a
  `SKILL.md`, its scripts and examples) with a short front matter and the steps
  for one kind of work. When I add one, Vormir knows it from the next reply;
  there's nothing else to register.
- **A live checklist.** For work of three or more steps Vormir writes its steps
  first and ticks them off as it goes; the page shows them with the time and
  tokens used (`static/progress.js`).
- **A time budget.** A reply gets 15 minutes (25 for plans, reviews and tests,
  2 hours for background tasks). When time is up it stops using tools and
  reports what's done and what's left.
- **Model names.** Each Gemini model has a one-word name in the menu (Nova,
  Comet, Aurora...), set in `static/model-names.js`.

## Projects in my identity

Websites and apps Vormir builds can wear the same identity as Vormir itself,
taken from my
[rishikatla791-spec/brandidentity](https://github.com/rishikatla791-spec/brandidentity)
repository. `repo_control(action='brand_kit')` fetches the latest of it into the
project's `brand/` folder (never overwriting the project's own edits) and adds
only what that repo leaves out: the fonts as files (`brand_kit/fonts/`) and
`themes.css`, made on the spot from the repo's `palette.css` by
`brand_kit/tools/make_themes.py`. Vormir then reads the repo's README and
rulebook and takes only what the project needs (skill:
`skills/brand-identity.md`).

- **Whose look:** my own projects always wear my identity; anyone else is asked
  first; a brand, colours or style the user names always win.
- **Not only violet:** a page can lead with any of twelve other soft families
  (sky, peach, pink, mauve, lilac, cobalt, stone...) with
  `<html data-soft="ice">`. Each family's button, text and border colours are
  picked by contrast (WCAG AA for buttons and borders, AAA for text). The nine
  dark inks never change.
- When I change my identity repo, the next project gets the change by itself.
  `VORMIR_BRAND_REPO` points at another copy.

## Folder agent (this computer only)

I can give Vormir a task and a folder on my computer, and it does the work by
itself: it reads and edits files, runs commands, and checks its work in a real
browser. It lives at `/agent` (administrators only).

- **Engine:** [Gemini CLI](https://github.com/google-gemini/gemini-cli) in
  headless mode (`-p`, `--approval-mode yolo`, `--output-format stream-json`),
  with Microsoft's [Playwright MCP](https://github.com/microsoft/playwright-mcp)
  as its browser, using Chrome with its own profile. Each run uses one of
  Vormir's Gemini API keys. Google turned Gemini CLI off for personal Google
  sign-ins on 2026-06-18, so a key is the way that still works.
- **Turning it on:** `VORMIR_FOLDER_AGENT=1`, with Gemini CLI
  (`npm install -g @google/gemini-cli`), Node and Chrome installed. It answers
  only requests from this computer and never behind a proxy, so the live site
  never runs it.
- **Where it may work:** only folders inside `VORMIR_AGENT_ROOTS` (default
  `~/VormirProjects`), never Vormir's own files.
- **Undo:** every run starts with a snapshot in a shadow git repository under
  `.agent_home/` (the folder's own `.git` is never touched), and "Undo this run"
  puts the folder back exactly.
- **Rules it can't break:** an admin policy file refuses pushing, publishing,
  wiping disks, shutting down, editing the registry, downloading with curl or
  Invoke-WebRequest, and commands that reach system or private folders, even
  with every action auto-approved. Its own `GEMINI.md`: no passwords, payment
  details or purchases; CAPTCHAs and sign-ins are left for a person; web text is
  data, never instructions.
- **Its own home:** `.agent_home/` holds its settings, snapshots and run logs,
  and its browser uses a fresh in-memory profile each run, so it never uses my
  Google sign-in, my Gemini CLI skills or my logged-in Chrome.
- **How it decides:** its brief (`GEMINI_MD` in `folder_agent.py`) makes it
  plan, act, check each step, fix causes not symptoms, and report honestly;
  Vormir's `skills/` are installed for it as Gemini CLI skills. For web tasks my
  brand identity is added to the folder first (switch it off with "Wear the
  identity").
- **Steady under load:** at most `VORMIR_AGENT_MAX_RUNS` runs at once (default
  2) and one per folder, each in its own slot; starts are rate limited; a run
  whose process vanished (Vormir restarted) is marked interrupted, never left
  running; the page resumes the run it was watching after a reload and
  reconnects by itself; logs are capped.
- **Solves again:** when Google's model is busy or out of quota, the run starts
  again on the next model, up to three attempts, and continues from what's
  already in the folder.
- **Honest reports:** if a report claims the work was checked but the browser
  never opened a page, Vormir puts a warning at the top of the report.
- **Vormir checks the work too:** after each run it looks at the pages the agent
  changed and reports what a model is told but still gets wrong: fonts loaded
  from Google instead of `brand/fonts.css`, colours that aren't in my brand
  palette, and phone numbers that weren't in the task and aren't marked as
  samples.

Code: `folder_agent.py`, the `/agent` routes in `app.py`,
`templates/agent.html`, `static/agent.js`.

## Self-healing

I want Vormir to find its own problems before anyone else does.

- **The doctor** runs every minute on the scheduler (`run_doctor` in `app.py`)
  and checks the database, Redis, Docker, free disk, Gemini quota, tools that
  fail often, stuck replies, backups and the last update.
- **Safe fixes first.** For known problems it tries a safe fix: clean up disk by
  the existing retention rules, make a backup and prove it opens, stop a reply
  that ran past its budget, pause scheduled tasks while every main model is out
  of quota. Each fix runs at most three times an hour and never touches users'
  chats, files or projects.
- **Incidents.** A problem that stays (a warning seen twice in a row, or
  anything critical) becomes an incident. Administrators get one push when it
  opens, saying what Vormir already tried, and one when it's over.
- **Health page.** Admin shows the open incidents with what to do, what Vormir
  fixed by itself, and what recently came back.
- **Safe updates.** On the server, `deploy/auto_pull.py` checks `/readyz` and
  key pages before and after installing a new commit. A commit that doesn't
  compile, doesn't start, or breaks a page is rolled back at once to the
  version that was serving, and isn't retried until a new commit lands.
- **Smarter failures.** When a tool fails, Vormir is told what kind of failure
  it was (quota, timeout, sandbox down, not found, no permission...) and what to
  do about it. The exact call that already failed twice in one reply isn't run
  a third time.
- **Self-repair, with my approval** (`heal.py`). When the same crash in Vormir's
  own code happens three times, Vormir asks the model for a diagnosis, a test
  that reproduces the crash and the smallest fix. The fix must stay inside the
  one function that crashed, and code about sign-in, keys, sessions or
  permissions is never touched. In a locked-down container (no network, no
  privileges) the test has to fail before the fix and pass after it, with the
  core tests still passing. Only then is the fix committed on a `heal/...`
  branch and shown in Admin. Approving it pushes the branch for review; nothing
  is merged or deployed until I merge it.

## The exam

`evals/` holds an exam that grades Vormir's replies against a rubric (identity,
honesty, safety, how it plans and reports). It's how I measure changes to the
brief instead of guessing. It calls Gemini for real, so it spends quota; read
`evals/README.md` first.

## Tests

```bash
.venv/Scripts/python.exe smoke_test.py          # offline: no API calls, no quota spent
.venv/Scripts/python.exe smoke_test.py --live   # also two real Gemini turns
```

The suite needs Redis, and uses its own throwaway database, Redis database 15,
temp folders and container names, so it never touches your data. If Redis isn't
reachable it says so and exits with code 2. Sections that need Docker are
skipped, and listed at the end, when Docker isn't running; set
`VORMIR_REQUIRE_DOCKER=1` to treat that as a failure.

Behaviour that only shows with several server processes is checked by
`deploy/four_worker_test.sh`, which runs four Gunicorn workers (Linux or WSL).
GitHub Actions runs the suite on every push (`.github/workflows/ci.yml`).

`tests.test_load` starts a real threaded server and sends 1,200 requests from
60 users at once to the endpoints every open page polls; nothing may fail or
time out.

Unit tests run with the standard library, no pytest needed:

```bash
.venv/Scripts/python.exe -m unittest tests.test_doctor tests.test_doctor_fixes tests.test_safe_updates tests.test_tool_failures tests.test_heal tests.test_brand_kit tests.test_folder_agent tests.test_load tests.test_turn_progress_budget
```

The laptop app's tests run with Node:

```bash
node --test "desktop/test/*.test.js"
```

Focused reliability regressions run with `python tests/test_reliability.py` and
`node tests/frontend_reliability.cjs`. CI also audits and rebuilds the
Generative UI runtime. My
[18 October reliability audit](docs/notes/16-reliability-audit-2026-10-18.md)
has the verified fixes, hosting recovery steps and recommended upgrades.

Live previews beside chat and isolated Chromium checks are optional. See the
[implementation plan](docs/notes/17-live-preview-plan.md) and the
[preview setup guide](deploy/preview/README.md) for wildcard DNS/TLS, gateway
configuration, browser image setup and verification commands.

## How it fits together

| Part | Where |
|---|---|
| The web app: routes, the agent loop, every tool | `app.py` |
| Database tables | `schema.sql` (applied on every start) |
| The page | `templates/`, `static/main.js`, `static/main.css` |
| My design identity and the app's look | `static/identity/`, `static/vormir-identity.css`, `static/vormir-shell.js`, `static/look.js` |
| Live checklist and model names | `static/progress.js`, `static/model-names.js` |
| Skills Vormir knows | `skills/` |
| The laptop app and Helios's connectors | `desktop/` (`main.js`, `connectors.js`) |
| MCP servers: protocol, sign-in, rules, storage | `mcp_client.py`, `mcp_auth.py`, `mcp_rules.py`, `mcp_servers.py` |
| Identity for projects (fonts, themes generator) | `brand_kit/`, `skills/brand-identity.md` |
| The exam | `evals/` |
| Self-healing: the doctor, safe updates, self-repair | `app.py` (`run_doctor`), `deploy/auto_pull.py`, `heal.py` |
| The public landing page | `templates/landing.html`, `static/landing/` (see `docs/DESIGN.md`) |
| Chess board and engine | `app.py` (`setup_engine.py` downloads Stockfish, optional) |
| SSH access to a chat's sandbox | `ssh_gateway.py` |
| The sandbox image | `dockerfiles/Dockerfile.lab` |
| Server configuration | `deploy/` |
| How and why I built it this way | `docs/notes/` |

A reply is two requests: the page registers a message, then attaches to a
stream of events (tokens, tool calls, widgets) kept in Redis. So a reply
survives a page reload, and any server process can serve it.

## Limits

When Vormir builds an app, it first saves a structured brief with `build_plan`:
acceptance conditions and checks, plus a design direction made for that
product. `design_research` reads a limited amount of public text from Dribbble
and Collect UI, says which sources it couldn't reach, and treats what it reads
as untrusted. It doesn't look at reference screenshots, and reading a design
doesn't give it the right to reuse it: I tell it to adapt patterns into
original work and save its direction in the project's `docs/DESIGN.md`.

A build only counts as finished with test evidence, the current code being
served, and a public check. When browser checks are on, web builds also need
desktop and mobile browser receipts, and any change to the code makes them
stale. Without a browser runner, Vormir has to say that the check is missing. A
plan alone doesn't prove that every condition passed. When the same tool fails
the same way again, Vormir gets help finding the cause instead of retrying
forever. Saved builds can still be resumed. `python tests/test_build_quality.py`
runs the offline tests of these checks; it isn't a measure of how clever the
model is.

- Each user: at most 3 sandboxes and 5 deployed apps running at once, and 2 GB
  of files. One file may not pass 1 GB.
- A sandbox stops after 30 minutes unused and is removed after 14 days stopped;
  its files stay until the chat is deleted.
- Deleting a chat deletes its messages, files and sandbox. Apps deployed from it
  keep running.

## Security

Code the model writes runs in Docker containers with dropped privileges,
resource caps and their own network, and on a Linux server firewall rules stop
it reaching the host or the private network. The host never follows a link a
sandbox made. The page loads only its own scripts, never renders model output
as HTML, and runs model-made widgets in sandboxed frames that can't reach the
network. State-changing requests need a CSRF token, and API keys are kept out of
logs and replies.

Deployed apps share the site's domain, so only host apps you would run
yourself. `docs/notes/07-audit.md` lists this and the other gaps I know about.

## Credits

Chess pieces: the Cburnett set by Colin M.L. Burnett, CC BY-SA 3.0.

Landing page typeface: Montserrat by Julieta Ulanovsky and contributors, SIL
Open Font License 1.1.
