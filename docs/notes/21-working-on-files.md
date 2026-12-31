# Working on files

2026-12-31. Rishi asked for direct file tools, so that Helios works on files at full speed without the desktop. Helios had
tools of its own to read, write and edit one file at a time, and each took milliseconds. The time went into the thinking
before each call, and into searching, which went through a command line (3 to 4 s to start, 8.7 s on average).

So `files_run` (`desktop/file-run.js`, `desktop/file-search.js`) doesn't read faster. It takes the whole job in one call:
find, search, read, write, edit, undo, up to 40 steps.

The same task for the real Helios, a rename through 27 files and a bug to find. All answers were right:

| | Time | Tool calls |
|---|---|---|
| Before | 39 and 42 s | 12 and 14 |
| With `files_run` | 32 and 33 s | 4 and 4 |
| In a folder outside its own, Desktop off | 38 s | 5 |

About 7 s of each is Vormir's choice of how hard to think, and the start.

## What it promises

- All of a call's changes are made, or none. Everything is worked out first; if a write fails, the others are put back.
- A file that something else changed in the meantime is left alone.
- `old` must be there exactly once, or `all: true` is given. A text that isn't there gets the nearest lines as an answer.
- Line endings, byte order mark and UTF-16 stay as they are. A file in an older alphabet can be read, not changed.
- The last 50 changes can be taken back, never over a later change.
- In Plan mode it only looks. Vormir's server says when such a reply begins and ends (`vormir/plan`).
- Which files are open to it is settled by `desk-files.js`, as for `desktop_files`: no keys, no app data, no scripts that run
  on a double-click.

## Links to files in an answer

Helios names files as `file:///C:/...` links. No page may open those, and the drawing step (`md-pipeline.js`) dropped them,
so "here are the clickable links" gave plain words. Now `static/local-files.js` reads the path, and in the desktop app the
name is a button:

- A file is shown in its folder, never opened: the answer could have been steered to name a program.
- A folder is opened, with a `\` at its end, so that Windows can't take it for a program of the same name beside it.
- Only this PC's drives. A network path would send the user's sign-in to whoever is there.
- In a browser it stays a name with the path as its tooltip: the page may be open on another device.

## Rules worth keeping

- Measure first. The request said that the tools were missing; the log said that they were there, and what was slow.
- A model sends `"true"` for `true`. Read it as yes, and refuse what is neither: silently taking it as no renamed too much.
- An edit that fits nowhere has to be said, also when the others fit.
- Searching runs in a thread of its own, with a time limit. A regex can run for ever, and nothing else may wait for it.
- Finding the line of a place by counting from the top each time is slow with many places: 60,000 took 18 s. Count once.
- Node's globs leave out names that begin with a dot, like `.github`.
- Helios reads a tool's description from a file before its first use, which costs one call. Keep the description complete, so
  that it needs no second look.
