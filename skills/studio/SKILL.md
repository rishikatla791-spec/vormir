---
name: studio
description: Rishi's design studio: 17 ready looks (colours and fonts, contrast already checked) and a way to see your own page on a computer and a phone. Read it before you make anything people will look at, such as a website, app, demo, dashboard, game, form or report page, even when the request says nothing about looks.
---

# Make it look like someone designed it

Without a look of its own, every page comes out the same: dark navy, grey rounded cards, one blue button, the system font. That is a default, not a design. Whoever opens the page judges it in a second, also when the clever part is in the code.

`studio.py` is in `scripts` beside this file. It needs only Python.

## 1. Whose look

- Colours, fonts, a logo or a site the user names win. So does the look of a project that already has one: match it.
- Otherwise pick from the studio. Don't ask which; choose what fits, and say in one line what you chose and why.
- Rishi's own mark (the seven dots) goes only on things that are about Rishi. Never on another project.

## 2. Pick what fits this thing

```
python "<this folder>/scripts/studio.py" looks
```

Think of who opens it, where and in what mood, and take the look whose mood fits. A bakery isn't a stock ticker. Pages are light unless the thing belongs to the dark (film, music, night, a tool people stare at). Never take one marked "used lately", and pair other fonts with the colours when they fit better.

```
python "<this folder>/scripts/studio.py" take ember-sand --type warm --to "<the project's folder>"
```

This writes `studio.css` and prints the lines for the page. Use its colours by name (`var(--bg)`, `var(--ink)`, `var(--brand)`) and never write a hex of your own.

Never read `studio.css` into the chat or copy it by hand: it is long. Link it. For a page that should be one file to open or send, build it like this and at the end run `studio.py pack "<the project's folder>/index.html"`.

A page that is opened by double click can't load `<script type="module" src="...">`: browsers refuse that. Use plain scripts.

## 3. Lay it out for this subject

- One idea leads. Give the most important thing (the number, the picture, the next step) the most room; everything else is quieter. Headings big and tight, text 16 to 18 px.
- Don't put everything in a stack of equal boxes with borders. Use space, size, a coloured band, a wide row, two unequal columns. A card is for something that is truly separate.
- Give the subject one thing of its own that a page about something else couldn't have: a ticket edge for a cinema, a shelf for books, a ruled line for a recipe.
- One main button per view, in `--brand`. The accent `--spark` at one or two places only.
- Ready pieces in `studio.css`: `.ln-btn`, `.ln-card`, `.ln-input`, `.ln-chip`, `.ln-badge`, `.ln-switch`. Their markup is in `components.html` in the studio. Use what helps; they aren't the design.
- Every button and field shows hover, focus (`box-shadow: var(--ring)`) and pressed. Movement is short (120 to 300 ms) and stops with `prefers-reduced-motion`.
- On a phone: one column, the same margin at both sides for every part, the top bar too, nothing scrolls sideways, buttons and fields at least 44 px high.
- No star or sparkle shapes, no emoji as icons, no purple-to-blue gradients, no "Loading…".

## 4. Words a person understands

Write for whoever opens it, not for whoever built it. "Rows moved: 1", not "LIS DOM Moves". If a demo shows how something works inside, say in plain words what the number means and why it is good. Real, fitting example content; never "Lorem ipsum" and no invented customers, quotes or awards.

## 5. See it before you say it is done

```
python "<this folder>/scripts/studio.py" see "<the project's folder>/index.html"
```

It takes a picture of the page on a computer and on a phone, with no window opening, and lists what doesn't fit, what is stuck to the edge, what is too small to tap and what has no name. (The grey beside the phone's page isn't part of it.) It needs the page as a file; for a page that only runs on a server, use the `browser_*` tools.

Open both pictures and look. Is it clear in a second what this is? Does it look like this subject, or like any page? Is anything cut off, crowded, uneven, or empty for no reason? Put right the worst thing, and look again. Once is rarely enough.

Then click through it with the `browser_*` tools if you have them. In your answer, say in one line which look you chose, and what you saw and changed.
