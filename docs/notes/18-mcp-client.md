# 18. Vormir as an MCP client

Built 2026-12-29 and 30. Before this, every service Helios could use was a connector written by hand. Now any server
that speaks the Model Context Protocol works, without new code for it.

## The pieces

| File | Its one job |
|---|---|
| `mcp_client.py` | Speaks the protocol, over HTTP or to a program on this PC |
| `mcp_auth.py` | Signs in (OAuth 2.1 with PKCE) and renews the sign-in |
| `mcp_rules.py` | Decides whether a call sends, deletes or pays, and whether the user asked for it |
| `mcp_servers.py` | Keeps each user's servers and runs `find` and `call` |
| `static/vormir-mcp.js` | The section in the Connectors panel |

All engines end in the same `mcp_run` in `app.py`: Gemini and OpenRouter call it as a Python function, Helios through
the desktop app's own tool server (`desktop/connectors.js`) and `/desktop/service`.

## What to understand

**Two generations of one protocol.** Until 2025-11-25 a client opened a session with `initialize`. Since 2026-07-28
there is no session: every request carries its own version and details. Vormir asks `server/discover` first and falls
back to `initialize` when the server is older. The answer decides which way the rest of the talk goes.

**One tool instead of hundreds.** Each tool's description costs room in every message. A few servers can bring a
hundred tools, so the model sees one tool, `mcp`, and a short list of names with what each takes. It calls directly
when that is clear, and `find` gives the full arguments when it isn't.

**A lost answer is not a failed call.** If the connection drops after a call was sent, the message may have gone out.
Vormir says it doesn't know and never repeats the call by itself.

**The server is not trusted.** Its names, descriptions and answers are written by someone else. They are cut to size,
marked as content, and can't give permission for anything. Permission comes only from what the user typed in this
turn. "Don't send it" takes it back. A scheduled task, a WhatsApp message or words heard in the room allow nothing
that can't be undone.

**A key belongs to one server.** The sign-in asks for a token for that exact address (RFC 8707), and the answer must
come from the issuer it was asked of (RFC 9207).

**Helios serves many chats from one process**, so a call doesn't say which chat it came from. Vormir then takes the
reply under way. If several are, the user must have asked for it in each of them.

## What the reviews caught

Two independent reviews read this before it went live. Each finding is now fixed and has a test.

- **A yes answers one thing.** At first, any "ok" let whatever was held back through, even a second try in the same
  turn. Now a yes counts only when it is the user's very next message, for the same tool and the same person or thing.
- **Reading a name is harder than it looks.** `message_delete` deletes, `send_draft` sends and `transfer_funds` pays.
  `mcp_rules.py` reads the whole name, and the test has about 250 names and sentences.
- **The same for the user's words.** "Summarize my latest email" is not permission to send one.
- **Trouble is not refusal.** A sign-in is forgotten only when the service says it is over, not when it is down.
- **A stranger's server can send anything.** A long header could freeze all of Vormir through a slow regular
  expression. Every size is now limited, and the slow patterns are gone.
- **Whoever starts a sign-in must finish it**, on the website. Otherwise a link sent to someone else would connect
  their account to yours. The older connectors had the same gap.

## Several lookups in one call (2026-12-30)

Helios and Claude got the same task: compare how React, Vue, Svelte, Angular and Solid update the screen, using
DeepWiki, then build a framework from the best of each. Claude's five questions took 21 seconds. Helios' five took
119, one after another.

The first fix was in the wrong place. `desktop/mcp-bridge.js` also puts calls in a queue, so it was taught to run
lookups together. Its tests passed, and the real Helios was no faster: AGY itself waits for one call before it sends the
next. That change was taken out again. A fix for speed isn't done until the real thing has been timed.

Now one `mcp` call can carry up to eight lookups in `calls`, and the Hub runs them at the same time. Only lookups:
`only_looks` in `mcp_rules.py` wants a word in the tool's name that says so (search, get, ask) and none that says more.
If one of them may send, delete or change something, or isn't known, nothing runs and Helios is told to call that tool by
itself, where the user's own words decide as before.

The second difference was in the checking. Helios' demo worked, but its design promised two things its code didn't do:
moving one row of 1,000 moved 999, and a click waited for all the background work. Its own test covered only what
worked. Claude's first version had a bug too, and a test found it. So Helios' instructions (`AGY_CONNECTOR_NOTE` in
`app.py`) and `skills/build-and-ship.md`, which the other engines read, now ask for one test per promise.

## Left out on purpose

- The old separate SSE transport, Client ID Metadata Documents, resources and prompts.
- A server's questions to the user in the middle of a call. Helios is told what it asked instead.
- Pictures in an answer reach Helios. The Gemini and OpenRouter engines are only told there was one.
- Public mode: strangers would be adding servers to a machine that isn't theirs.

## Tests

`tests/test_mcp_client.py`, `tests/test_mcp_servers.py`, `tests/test_mcp_app.py`, with pretend servers of both
generations in `tests/mcp_fakes.py`.
