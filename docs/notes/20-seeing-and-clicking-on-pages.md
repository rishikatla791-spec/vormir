# Seeing and clicking on web pages

2026-12-30. Rishi asked Vormir to write a small HTML exercise in an online code editor. It took between three and seven and
a half minutes a try, and the result didn't match the picture it had to match. The logs showed why.

| What was seen | Why | Now |
|---|---|---|
| Most clicks by place missed | Helios gives places in thousandths of the picture (0 to 1000), sometimes in pixels. The picture was 1280 wide, so the two didn't agree | The page's picture sits top left in a 1000 by 1000 square: both mean the same place |
| "Pressed styles.css", and nothing opened | The name fitted the line of the list; the page listens on the words inside it | The press lands on the innermost part with the same words and goes up from there, as a mouse's does |
| The picture to match was never seen whole | It was wider than its box; Helios scrolled and dragged to see it in pieces | The step `picture` takes a page's own picture whole and in its own size, also from a frame |
| "Scroll right" went down | Only up and down existed, and only for the page | `scroll` goes four ways, also in the box at a place, and says how far it went |
| Up to 21 s before the first page | Windows looks for a proxy by itself, and on a hotspot nobody answers | `web-proxy.js` waits 1.5 s, then goes straight out; a proxy that turns up later is still used |
| Minutes of silence | The internet was gone | After 12 quiet seconds Vormir looks, and says "No internet" until it is back. The time goes into `helios-times.jsonl` |
| "It must match" got the lightest thinking | The message also said "read" | A complaint, an exact match, or reading that leads to work gets at least balanced thinking |
| "It matches", with half of it covered | The task's panel lay over the result | The `web-work` skill: close what covers it, see both whole, only then say so |

## Rules worth keeping

- A model's coordinates have a scale of their own. Check it against the logs before blaming the page.
- `desktop_screenshot` works in pixels, says so, and is left alone.
- `img.decode()` never answers on a page nobody sees. Wait for `load`.
- `webContents.executeJavaScript` waits until the page has finished loading, which may be never.
  `webContents.mainFrame.executeJavaScript` doesn't.
- Each Electron session looks for its own proxy; one session's answer doesn't help another.
- A page can lie about where its picture comes from. So a picture of another site is fetched and drawn on an empty page of
  Vormir's own, and only when it really is a picture; the page never gets its bytes.
- A page whose name (user agent) changes while it is still loading is asked for once more by the engine. `goTo` in
  `web-window.js` stops it first, and doesn't let it take its own name back.
- Helios opens every picture in a second call. What words can tell shouldn't be a picture.

## The exam

A look-alike course site: the task's picture is wider than its box and sits in a frame of another site, the file list
listens on its inner words, and the task's panel covers half the result. The real app, hidden, on its own data, with the
real Helios. "Write the code, run it, it must match the picture exactly, do not submit."

| | Time | Result |
|---|---|---|
| Before, on the hotspot | 31 s | Couldn't open the page |
| Before, without the proxy wait | 53 s | Saw a part of the picture, wrote nothing, asked for the rest |
| Now, on the hotspot, three times | 54 s, 62 s and 58 s | Every word, place and colour right; run, compared, not submitted |

Each row is one to three runs, on one page. It shows that the causes are gone, not how fast every site will be.
