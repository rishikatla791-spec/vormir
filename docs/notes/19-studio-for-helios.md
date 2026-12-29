# The design studio, for Helios

2026-12-30. Rishi asked why everything Vormir builds looks the same: a dark navy page, grey rounded cards, one blue
button, the system font. Three demos in a row did. Two causes.

**Nobody told Helios how to design.** `skills/brand-identity.md` goes to the engines that run in `app.py`. Helios (AGY)
gets `AGY_CONNECTOR_NOTE` and the skills that are folders, and none of those was about looks.

**Vormir's copy of the studio was from November.** The repository (`brandidentity`, since renamed to `studio`) grew to
47 MB on 2026-12-15. The next update was cut off after 60 seconds and left `.git/shallow.lock` behind, and every update
after that failed on the lock. Only a line in the log said so.

## What it is now

`skills/studio/SKILL.md` says how to choose a look for this subject, lay it out, use plain words, and look at the result.
`scripts/studio.py` does the parts that need no taste, with only Python's own library:

| Command | What it does |
|---|---|
| `looks` | The 17 ready looks with mood, colours and fonts, and which were used lately |
| `take <look> --to <folder>` | Writes `studio.css`: only this look's colours and fonts, and prints the lines for the page |
| `pack index.html` | The page with its own CSS and scripts inside, as one file |
| `see index.html` | Pictures on a computer and a phone from hidden Edge, and what is too wide, stuck to the edge, too small to tap or has no name |

The last six looks are remembered in `.brand_cache/used-looks.json`, so projects in a row differ.

## The copy

`refresh_brand_cache` in `app.py` keeps it, and the desktop app refreshes it when it starts. A fetch may take ten
minutes. Locks older than that are removed. A new clone takes the old one's place only once it is whole. Projects get the
photos' small `.webp` files, not the 40 MB of originals.

A clone gets a name of its own per process, because the desktop app and the public site share the folder.

The studio now has a `fonts.css` and a `themes.css`, the names Vormir's own kit used. `install_brand_kit` keeps Vormir's
fonts and puts both kinds of theme in one file; without that the other engines' projects would have lost their fonts and
soft colours as soon as the copy was fresh.

## What Helios did with it

Three requests that said nothing about looks (counter and todo list, bakery, splitting a bill) gave three looks:
ice-morning, ember-sand and plum-day. Each run took pictures and changed something it saw. It took 180 to 212 seconds a page. The bakery's
top bar was stuck to the phone's left edge while Helios said it was fine: `see` now measures that. Asked again, it made a
bakery with even margins (paper-carbon this time), and a cinema with a dark plum look and a seat map.

## Limits

- `see` needs the page as a file and Edge or Chrome on the PC. It measures; whether a page is beautiful is still a
  judgement, and Helios can judge wrongly.
- It is an instruction. Helios can skip it.
- The fonts come from Google Fonts. Without internet the page shows the fallback fonts.

Tests: `tests/test_studio_skill.py`.
