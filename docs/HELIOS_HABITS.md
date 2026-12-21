# Teaching Helios the ten habits

Helios (the `agy` CLI on Gemini) is Vormir's brain. Speed and accuracy come from what is built around it. These are
the ten habits Claude uses when it automates a computer. Vormir learns them **one at a time**, in the order below.
Each habit is finished as code, a note for Helios and tests, then measured before and after and made live, before the
next one starts.

| Order | Habit | What it means for Vormir | Status |
|---|---|---|---|
| 1st | 9. Always ready | One Helios runs from the moment Vormir opens, for every chat | **Done (2026-12-21)** |
| 2nd | 6. Small thinking for small steps | Each message gets the thinking it needs: light for small ones, medium for work | **Done (2026-12-22)** |
| 3rd | 1. Shortest road | Direct tools and commands before clicking; clicking before screenshots | Next |
| 4th | 2. Read the screen as text | Read buttons by name before acting; screenshots only where nothing can be read | Half there |
| 5th | 8. Read only what's needed | Tools answer with what was asked for, not everything on screen | Not started |
| 6th | 3. Many steps at once | Helios plans a task as one script; Vormir runs it at machine speed | Half there |
| 7th | 4. Check every step | Every step says what must be true after it; nothing is "done" without proof | Half there |
| 8th | 5. Find the cause | On a failure, Helios gets the exact error and the screen, and goes on from that step | Not started |
| 9th | 7. Memory of lessons | A lesson is saved by itself after a failure; a task that worked replays without a model | Half there |
| — | 10. Safety | Consent rules, messages only to the user, never paying | Done |

## How it is measured

Every Helios turn writes one line to `helios-times.jsonl` in Vormir's data folder, and a line to `server.log`. Each
line records when Helios was ready, its first step, the end of the turn, how many tools it used and how it ended. It
records no words. Use these lines to compare each habit before and after.

## 9. Always ready (done)

**Before:** each chat started its own `agy --print` process, which loads its servers and tools every time. Only the
chat answered last kept its process, so a new chat, or switching back to an older one, waited for a full start.

**After:** one `agy acp` process (the Agent Client Protocol) serves every ordinary chat: `helios_acp.py`, started
in the background when Vormir opens (`helios_prewarm` in `desktop/serve.py`). Each chat is a session in it:
- It opens in 0.03 to 0.08 s, in the chat's own folder.
- It resumes the chat's conversation, including conversations started by `agy --print`.
- It sets its mode and model.
- It can be stopped on its own without touching other chats.

Several chats can work at the same time. A task in Vormir's own Windows keeps its own process, because its tools are
those of that Windows session.

Measured on 2026-12-21 with the real agy 1.6.1, a one-word answer, gemini-4-hydrogen-high:

| | Before | After |
|---|---|---|
| New chat, first message | 23.0 s | 2.9 s |
| Same chat, next message | 2.9 s | 2.7 s |
| Switching to an older chat | 25.4 s | 3.3 s |
| Vormir opening | nothing ready | ready in 3 s, in the background |

**Rules kept:**
- A command of Helios's own that goes round Vormir's rules (typing or sending by itself) ends the whole process,
  because only that ends what the command started.
- A stopped, failed or overrun turn is cancelled in its session.
- At most 8 sessions stay loaded; the least recently used one is closed.
- If Helios stops, it is started again once for the next message.

**Tests:** `tests/test_helios_acp.py` drives a real process that speaks the same protocol
(`tests/fake_acp_agent.py`). `tests/test_agy.py` covers the process that Own Windows tasks use.

**Switch:** `VORMIR_AGY_ACP=0` goes back to a process per chat.

## 6. Small thinking for small steps (done)

**Before:** every message, from "hi" to a whole build, made Helios think at "high".

**After:** thinking is on **Auto** by default. The always-ready Helios picks the level per message, using the sorter
Vormir already had for its Gemini tiers (`classify()` in `app.py`):

| The message | Thinking |
|---|---|
| A greeting, a short question, reading a text | Low |
| Any work: files, apps, the desktop, data, bugs, builds | Medium |
| "Try again" after an answer that failed or never started | High |

The model family stays the user's own; only the level changes, through `session/set_model`, which costs nothing
when the level is unchanged. A follow-up ("yes, do it") keeps the depth of the turn before it. In the composer's
model menu, **Reasoning effort** offers Auto first; picking a level there (or in Settings) fixes it
(`users.helios_thinking`). Own Windows tasks keep their model, since a new level there means a new process.

**Why medium, not high, for hard work.** Measured on 2026-12-22 with the real agy, on eight real tasks (a greeting,
a sum, making a file, four commands, reading a table, fixing a bug, fixing two bugs, a two-condition question over
orders), each at every level, twice. Every level got every task right. High was fastest at nothing: it
over-explores (9 steps for a bug that low fixed in 5). Low rushes on harder work and needs extra steps. On the two
hard tasks: medium 57 s, low 86 s, high 89 s.

| All eight tasks, per round | Before (always high) | After (Auto) |
|---|---|---|
| Time | 134 s | 113 s (about 15% faster) |
| Right answers | 16 of 16 | 16 of 16 |

**What this habit doesn't fix:** each shell command takes about 4 s to run, even `echo`, and Helios thinks about
3 s between steps. Four tiny commands still take about 27 s. That is habits 1 (shortest road) and 3 (many steps at
once).

**Tests:** `tests/test_helios_acp.py` (the level per message, the user's family, a level not offered, fixed
thinking, follow-ups, retries, the setting). The stopwatch line now says how the level was chosen (`"thinking":
"auto: core"` or `"fixed"`).
