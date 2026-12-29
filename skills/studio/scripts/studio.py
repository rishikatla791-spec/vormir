"""Rishi's design studio for a project: pick a look, put it in the project, look at the result. Only Python's own library.

  python studio.py looks                                the looks, and which were used lately
  python studio.py take ember-sand --type warm --to .   writes studio.css there, and says how to use it
  python studio.py pack index.html                      the page with its own CSS and scripts inside, as one file to send
  python studio.py see index.html                       pictures of the page on a computer and on a phone, and what is wrong

The studio is Vormir's copy of https://github.com/rishikatla791-spec/studio (app.py refresh_brand_cache keeps it fresh).
"""
import argparse
import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

CACHE = Path(__file__).resolve().parents[3] / ".brand_cache"
STUDIO = Path(os.environ.get("VORMIR_STUDIO_DIR") or CACHE / "brandidentity")
USED = Path(os.environ.get("VORMIR_STUDIO_USED") or CACHE / "used-looks.json")
REMEMBER = 6                    # looks used lately, which the next project shouldn't take again
PHONE, COMPUTER = (390, 844), (1280, 900)
EDGE_S = 40
KEEP_PICTURES_S = 24 * 3600


def read(name: str) -> str:
    try:
        return (STUDIO / name).read_text(encoding="utf-8")
    except OSError:
        sys.exit(f"The studio isn't on this PC yet ({name} is missing in {STUDIO}). Vormir fetches it when it starts; try again in a "
                 "minute. Until then design by the rules in SKILL.md with colours and fonts of your own.")


def themes() -> dict:
    text = read("themes.js")
    return {t["name"]: t for t in json.loads(text[text.index("["):text.rindex("]") + 1])}


def type_sets() -> dict:
    """name -> {display, text, mono, mood, href}, from looks.js."""
    text = read("looks.js")
    base = re.search(r"var G = '([^']+)'", text).group(1)
    found = {}
    for name, body in re.findall(r"^ {4}(\w+): \{(.*?)\}", text, re.M | re.S):
        fields = dict(re.findall(r"(\w+): '([^']*)'", body))
        found[name] = {**fields, "href": base + re.search(r"href: G \+ '([^']+)'", body).group(1)}
    return found


def looks() -> list:
    """The ready pairs of colours and fonts; not the studio's own."""
    return [dict(re.findall(r"(\w+): '([^']*)'", row)) for row in re.findall(r"\{ theme:[^}]*\}", read("looks.js")) if "studio: true" not in row]


def used() -> list:
    try:
        kept = json.loads(USED.read_text(encoding="utf-8"))
        return [str(x) for x in kept][-REMEMBER:] if isinstance(kept, list) else []
    except (OSError, ValueError):
        return []


def rules(theme: str) -> str:
    """This theme's part of themes.css."""
    blocks = re.findall(r"^[^\n{}]*\[data-palette=\"" + re.escape(theme) + r"\"\][^{}]*\{[^{}]*\}", read("themes.css"), re.M)
    if not blocks:
        sys.exit(f"themes.css has no colours for {theme}.")
    return "\n".join(blocks)


def value(css: str, name: str) -> str:
    found = re.search(rf"--{name}:\s*(#[0-9A-Fa-f]{{6}})", css)
    return found.group(1) if found else "?"


def show_looks() -> None:
    known, sets, lately = themes(), type_sets(), used()
    print("Colours and fonts that go together. Take one, or pair any colours with any fonts.\n")
    for look in looks():
        name, t = look["theme"], known[look["theme"]]
        css, fonts = rules(name), sets[look["type"]]
        print(f"{name}{' (used lately: take another)' if name in lately else ''}: {t['mood']}. {'Dark' if t['dark'] else 'Light'} page {value(css, 'bg')}, "
              f"button {value(css, 'brand')}, accent {value(css, 'spark')}. Fonts {look['type']}: {fonts['display']} with {fonts['text']}, {fonts['mood']}.")
    print("\nAll fonts: " + "; ".join(f"{n} ({s['display']}, {s['mood']})" for n, s in sets.items()))


def take(theme: str, kind: str, to: Path) -> None:
    known, sets = themes(), type_sets()
    if theme not in known:
        sys.exit(f"There is no look {theme}. There are: {', '.join(known)}")
    kind = kind or next((x["type"] for x in looks() if x["theme"] == theme), "signature")
    if kind not in sets:
        sys.exit(f"There are no fonts {kind}. There are: {', '.join(sets)}")
    font = re.search(r"\[data-type=\"" + kind + r"\"\]\s*\{[^}]*\}", read("type-sets.css")).group(0)
    to.mkdir(parents=True, exist_ok=True)
    parts = [f"/* The look {theme} with the fonts {kind}, from Rishi's studio. Change the page's own CSS, not this file. */",
             read("tokens.css"), read("brand.css"), rules(theme), font]
    (to / "studio.css").write_text("\n\n".join(parts), encoding="utf-8", newline="\n")
    USED.parent.mkdir(parents=True, exist_ok=True)
    USED.write_text(json.dumps([*(x for x in used() if x != theme), theme][-REMEMBER:]), encoding="utf-8")
    css = rules(theme)
    print(f"""Written: {to / 'studio.css'}

In the page:
<html lang="en" data-palette="{theme}" data-type="{kind}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="{value(css, 'bg')}">
<link rel="stylesheet" href="{html.escape(sets[kind]['href'])}">
<link rel="stylesheet" href="studio.css">

Colours to use (never a new hex): --bg --bg-2 --surface --surface-2 (grounds), --ink --ink-body --ink-soft --ink-faint (words),
--line --line-strong --line-loud (borders; loud for fields), --brand with --on-brand (main button), --brand-soft --brand-text,
--spark with --on-spark (one accent), --ok --warn --bad with -text and -soft, --ring (focus), --lift-1 --lift-2 --lift-3 (shadows).
Fonts: --font-display (headings), --font-text, --font-mono (small labels and numbers).""")


def pack(page: Path) -> None:
    """One file that opens anywhere by double click. What comes from the web (the fonts) stays a link."""
    page = page.resolve()
    if not page.is_file():
        sys.exit(f"There is no page {page}")
    root, text = page.parent, page.read_text(encoding="utf-8")

    def own(address: str) -> str | None:
        """The text of a file of this project."""
        file = (root / html.unescape(address).split("?")[0]).resolve()
        if re.match(r"[a-z][a-z0-9+.-]*:|//", address, re.I) or not file.is_relative_to(root) or not file.is_file():
            return None
        return file.read_text(encoding="utf-8")

    def style(m: re.Match) -> str:
        address = re.search(r"""\bhref=["']([^"']+)""", m.group(0))
        css = own(address.group(1)) if address and re.search(r"""\brel=["']?stylesheet""", m.group(0), re.I) else None
        return m.group(0) if css is None else "<style>\n" + css.replace("</style", "<\\/style") + "\n</style>"

    def script(m: re.Match) -> str:
        js = own(m.group(2))
        if js is None:
            return m.group(0)
        if re.search(r"^\s*(?:import|export)\b", js, re.M):
            sys.exit(f"{m.group(2)} uses import or export, which can't work inside one file. Write it as a plain script first.")
        kind = "" if "module" not in m.group(1) + m.group(3) else ' type="module"'
        # defer means after the page is there; a script inside the page has no defer, but a module always waits.
        late = ' type="module"' if re.search(r"\bdefer\b", m.group(1) + m.group(3)) and not kind else kind
        return f"<script{late}>\n" + re.sub(r"</(script)", r"<\\/\1", js, flags=re.I) + "\n</script>"

    text = re.sub(r"<link\b[^>]*>", style, text, flags=re.I)
    text = re.sub(r"""<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*</script>""", script, text, flags=re.I)
    out = page.with_name(f"{page.stem}-one-file.html")
    out.write_text(text, encoding="utf-8", newline="\n")
    print(f"Written: {out}")


# --------------------------------------------------------------------------- looking at the page
def edge() -> str | None:
    places = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    there = [Path(p, *tail) for p in places if p for tail in (("Microsoft", "Edge", "Application", "msedge.exe"), ("Google", "Chrome", "Application", "chrome.exe"))]
    return next((str(p) for p in there if p.is_file()), None) or shutil.which("google-chrome") or shutil.which("chromium")


# The page in a frame of the size asked for (a window can't be as narrow as a phone), and what doesn't fit in it.
FRAME = """<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:#8a8a8a}iframe{border:0;display:block;width:%(w)dpx;height:%(h)dpx}</style>
<iframe id="f" src="%(src)s"></iframe><script id="said" type="text/plain"></script><script>
f.onload = () => setTimeout(() => { const d = f.contentDocument, w = f.contentWindow, bad = [];
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + " " + JSON.stringify((e.innerText || e.placeholder || e.getAttribute("aria-label") || "").trim().slice(0, 40));
  const over = d.documentElement.scrollWidth - w.innerWidth;
  if (over > 1) { bad.push("scrolls sideways by " + over + " px"); for (const e of d.body.querySelectorAll("*")) if (e.getBoundingClientRect().right > w.innerWidth + 1) { bad.push("too wide: " + name(e)); if (bad.length > 5) break; } }
  if (%(phone)s) for (const e of d.querySelectorAll("button,select,input:not([type=checkbox]):not([type=radio]):not([type=hidden])")) { const r = e.getBoundingClientRect(); if (r.width && r.height < 40) bad.push("too small to tap (" + Math.round(r.height) + " px high): " + name(e)); }
  if (%(phone)s) { const walk = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT), seen = new Set(), at = d.createRange();
    while (walk.nextNode()) { const n = walk.currentNode, e = n.parentElement; if (!/\\S/.test(n.data) || seen.has(e) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(e.tagName)) continue; seen.add(e);
      at.selectNodeContents(n); const r = at.getBoundingClientRect(), s = w.getComputedStyle(e);
      if (r.width > 2 && r.height > 2 && r.left > -1 && r.left < 8 && s.visibility !== "hidden" && s.opacity !== "0" && s.textAlign !== "center") bad.push("stuck to the edge of the screen: " + name(e));
      else if (r.width > 2 && r.height > 2 && r.bottom > 4 && r.top < 6 && s.visibility !== "hidden" && s.opacity !== "0") bad.push("stuck to the top of the screen: " + name(e)); } }
  for (const e of d.querySelectorAll("button,a,input,select,textarea")) if (!(e.innerText || e.value || e.placeholder || e.title || e.getAttribute("aria-label") || (e.labels && e.labels.length) || e.querySelector("img[alt],svg[aria-label]")) && e.type !== "hidden") bad.push("no name for screen readers: " + e.outerHTML.slice(0, 80));
  if (!/\\S/.test(d.body.innerText)) bad.push("the page is empty");
  said.textContent = JSON.stringify({ bad: [...new Set(bad)].slice(0, 12), tall: d.documentElement.scrollHeight });
}, 1500);</script>"""


def run_edge(program: str, page: Path, size: tuple, *more: str) -> str:
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        done = subprocess.run([program, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files", "--no-first-run", f"--user-data-dir={profile}",
                               f"--window-size={size[0]},{size[1]}", "--virtual-time-budget=6000", *more, page.as_uri()],
                              capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=EDGE_S)
    return done.stdout


def see(page: Path) -> int:
    page = page.resolve()
    if not page.is_file():
        sys.exit(f"There is no page {page}")
    program = edge()
    if not program:
        sys.exit("Neither Edge nor Chrome was found, so look at the page with the browser_* tools instead.")
    for old in Path(tempfile.gettempdir()).glob("studio-see-*"):        # the pictures of days ago
        if time.time() - old.stat().st_mtime > KEEP_PICTURES_S:
            shutil.rmtree(old, ignore_errors=True)
    folder = Path(tempfile.mkdtemp(prefix="studio-see-"))

    def one(label: str, size: tuple) -> tuple:
        w, h = size
        frame, picture = folder / f"{label}.html", folder / f"{label}.png"
        fill = {"src": html.escape(page.as_uri()), "w": w, "phone": "true" if label == "phone" else "false"}
        frame.write_text(FRAME % {**fill, "h": h}, encoding="utf-8")
        try:
            said = re.search(r'<script id="said"[^>]*>(\{.*?\})</script>', run_edge(program, frame, (max(w, 600), h), "--dump-dom"), re.S)
            told = json.loads(html.unescape(said.group(1))) if said else {"bad": ["the page couldn't be read; look at the picture"], "tall": h}
            tall = max(h, min(int(told["tall"]), 3200))
            frame.write_text(FRAME % {**fill, "h": tall}, encoding="utf-8")
            run_edge(program, frame, (max(w, 600), tall), f"--screenshot={picture}")
        except subprocess.TimeoutExpired:
            told = {"bad": ["the browser took too long: is something on the page running without end?"]}
        return f"{label} ({w} px wide): {picture if picture.is_file() else 'no picture'}", told["bad"]

    with ThreadPoolExecutor(2) as pool:
        seen = list(pool.map(one, ("computer", "phone"), (COMPUTER, PHONE)))
    wrong = any(bad for _, bad in seen)
    for line, bad in seen:
        print(line + "".join(f"\n  - {b}" for b in bad))
    print("\nOpen both pictures with your file viewer and look at them" + (", then put right what is listed above." if wrong else ". Nothing was found by measuring; judge how it looks yourself."))
    return 1 if wrong else 0


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    do = p.add_subparsers(dest="do", required=True)
    do.add_parser("looks")
    t = do.add_parser("take")
    t.add_argument("theme")
    t.add_argument("--type", default="")
    t.add_argument("--to", type=Path, default=Path("."))
    do.add_parser("pack").add_argument("page", type=Path)
    do.add_parser("see").add_argument("page", type=Path)
    a = p.parse_args()
    if a.do == "looks":
        show_looks()
    elif a.do == "take":
        take(a.theme, a.type, a.to)
    elif a.do == "pack":
        pack(a.page)
    else:
        return see(a.page)
    return 0


if __name__ == "__main__":
    sys.exit(main())
