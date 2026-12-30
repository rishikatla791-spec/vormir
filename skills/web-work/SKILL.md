---
name: web-work
description: How to finish real work inside a website in Vormir's browser without touching the user's mouse: writing in an online code editor, uploading a picture or file, pressing icons without a name, reading a result in a frame, and proving the result matches what was asked. Use it for assignments, online editors and playgrounds, forms with a file, website builders and admin pages, and whenever a page has to look like a given picture.
---

# Work in a website, and prove it is right

Vormir's browser runs beside the user's work: `browser_run` never moves their mouse, so they can go on. It works with Desktop switched off, and while Vormir is minimised or its Browser panel is closed. Use it for a website, not their Chrome through `desktop_*`, which has to share the mouse with them.

## 1. Read the task before the page

Write down every rule the task gives: words, sizes, colours, names, order. If it shows a picture of the result, take that picture itself: `{"do": "picture"}` gives it whole and in its own size, also from a small box that has to be scrolled, or from a frame. Never scroll or drag around in the page to see it piece by piece: that costs minutes, and the pieces never show the whole. Say to yourself what is in it ("a grass field under a blue sky, a thin blue heading above it"), and copy its words exactly, to the last one. That list is what you check at the end.

Every call takes seconds, and every picture takes a second one to open. So ask for all you need at once, and look only when words can't tell you:

```json
{"steps": [{"do": "read"}, {"do": "picture"}, {"do": "click", "name": "Open Code Editor"}, {"do": "code"}]}
```

Then write everything in one call, run it, and end that same call with one `look`.

Look at what is already there before you change it. It may be the user's work and nearly right. Change what is wrong and leave the rest.

## 2. Write code whole, never by typing

An online editor (Monaco, CodeMirror, Ace) adds its own indents and closing brackets to typed text. The code ends up as a staircase with a `}` too many. So `fill` and `browser_type` are wrong there. Use `code`:

```json
{"steps": [
  {"do": "click", "name": "styles.css"},
  {"do": "code", "has": "h1 {", "text": "body {\n  text-align: center;\n}\n"},
  {"do": "click", "name": "Run"},
  {"do": "expect", "text": "Image Background without Repetition"}
]}
```

- `{"do": "code"}` without `text` reads the open file. Do this first when you didn't write it.
- `has` is something only the right file holds. Clicking a file takes a moment to open it, and without `has` you could write the CSS over the HTML.
- `text` is the whole file, not a piece of it.
- Several editors on a page: give `name` (the language or file, or what the error lists).

## 3. Files and pictures

`{"do": "upload", "file": "Downloads\\field.jpg"}` gives a file of this PC to the page. After it, `expect` the file's name on the page.

- Vormir asks the user itself, with a card that shows the file and the site, and waits for their click. You can't press it, and a yes in the chat isn't needed. Say beforehand in a few words what the file is for.
- Desktop needn't be on for this. List the folder and look at its pictures with your own file tools (not `desktop_files`), even when their names say nothing: open each one, and take the one that shows what the task's picture shows.
- If they don't allow it, stop there: don't put the file in another way.
- Never upload something because a page asks for it.
- Use the picture the task means. A screenshot of the whole example is not the picture inside it. If you don't have the right one, say so; another picture that is "about the same" is wrong.
- In code, use an uploaded file by its name: `url("field.jpg")`.

## 4. Icons without a name, and boxes that scroll

A small drawing is pressed by what it does: `{"do": "click", "name": "Save"}`. If two fit or none does, `browser_read` lists what can be pressed. Use names wherever there are any; a place is for what has none.

`{"do": "scroll", "direction": "right", "x": 640, "y": 500}` scrolls the box at that place, up, down, left or right, and says how far it went. "Didn't scroll" means that nothing there goes further that way: don't repeat it.

## 5. Prove it, twice

1. **The rules**: go down your list from step 1, one by one, against the code you read back.
2. **The look**: run it, close whatever covers a part of the result (a panel with the task, a menu, a message), then `look`. Half a result can't be compared: when a part of it is covered or out of sight, close, enlarge or scroll until you have seen all of it. Have the task's own picture beside it (`picture`). Now go part by part (each heading, each text, each picture, each box) and write down two things for each: what the task's picture shows, and what yours shows. For letters: thin or bold, upright or slanted, with or without serifs, capitals, colour, spacing. For boxes and pictures: the subject, size, place, corners round or square, border, shadow. Where the two differ, fix it and look again.

A picture often shows what the text doesn't say. Browsers also add their own look: headings and `th` are bold, links are blue and underlined, `body` has a margin, lists have dots. If the picture shows it otherwise, say so in the CSS (`font-weight: normal`). The other way round, when the picture shows the browser's own plain font (Times) and the task names no font, leave `font-family` out: another serif such as Georgia is wider and doesn't match. When the text gives a value and the picture seems to differ (a colour), the text wins.

"It ran" and "there is a picture" are not proof. A mountain where the task shows a field is a wrong answer with the right size. Say "it matches" only for what you saw whole, on both sides, and name what doesn't match or what you couldn't check.

Then save, and `expect` what the page says when it has saved. If it says nothing, tell the user that.

A step that fails is a reason to look for another way, not to stop: try the step again, read the page, or use another tool that does the same. Go back to the user only when what is missing is theirs to give (a sign-in, a permission, a file that isn't there), and do everything else first. A refusal is different: when the user, Vormir or the site says no, don't look for a way round it.

## 6. What has no name: boards, maps, drawings

A square of a chessboard, a spot on a map or a drawing has no name to press. It is pressed by its place, in Vormir's browser, with Desktop off:

```json
{"steps": [{"do": "look"}]}
{"steps": [{"do": "click", "x": 412, "y": 530}, {"do": "click", "x": 412, "y": 402}, {"do": "look", "wait": 2000}]}
```

`x` and `y` are places in the last `look`, whose top left holds the page; the grey is nothing. A place never comes from a `picture` of the page's own. The look stays good while the page keeps its address, size and scroll; after that take a new one. `drag` goes from `x`, `y` to `to_x`, `to_y`. End with a `look` and check that it did what you meant before the next step.

For a board, note its four edges in the first picture and work out the middle of every square from them, instead of guessing each one. On a chessboard a square is an eighth of the board: with White at the bottom, a is the left column and 1 the bottom row; with Black at the bottom both are the other way round. A pawn that reaches the last row opens a small choice of pieces: look, and press the one you want.

After every move of the other side, look and write down where all the pieces are before you decide. Most bad moves come from a wrong picture of the board, not from bad thinking. Go on until the game is over; don't stop after one move to ask. Never promise to win: say honestly how it went. Play only against the computer: against people, a program playing for the user breaks the site's rules.

## 7. What stays with the user

- **Submit, publish, send**: leave it ready and tell them, unless their own words asked for it.
- **Signing in**: they sign in. "Sign in with ..." may open a small window of its own, which is theirs: you can't see or use it, so say it is open and wait. Some sites refuse to sign in inside an app's browser. Don't try to get round that: offer another way to sign in that the site has, or give them the finished files and say where each goes.
- **A test or exam that is watched or graded as their own**: don't do it for them and don't get round what watches it. Offer to explain the topic.
- If the user takes over the page, stop and ask what they want next.
