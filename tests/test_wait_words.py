"""Vormir's waiting lines (static/wait-words.js): film quotes on the desktop, own words on the web."""
import json
import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "static" / "wait-words.js"

RUN = r"""
const fs = require("fs"), vm = require("vm");
const [file, desktop] = process.argv.slice(1);
const window = desktop === "1" ? { vormirDesktop: {} } : {};
vm.runInNewContext(fs.readFileSync(file, "utf8"), { window });
const w = window.VORMIR_WAIT;
console.log(JSON.stringify({ desktop: w.desktop, words: w.words, quotes: w.QUOTES, spirit: w.SPIRIT,
  shown: w.words.map(w.text), plain: w.text("Suiting up"), ends: w.text("Done."), frozen: Object.isFrozen(w) }));
"""


@unittest.skipUnless(shutil.which("node"), "needs Node")
class WaitWords(unittest.TestCase):
    def load(self, desktop: bool) -> dict:
        out = subprocess.run(["node", "-e", RUN, str(SCRIPT), "1" if desktop else "0"],
                             capture_output=True, text=True, encoding="utf-8", timeout=30, check=True)
        return json.loads(out.stdout)

    def test_the_desktop_quotes_the_films(self):
        w = self.load(True)
        self.assertTrue(w["desktop"])
        self.assertEqual(w["words"], w["quotes"])
        self.assertIn("“I am Iron Man.” Tony", w["words"])
        self.assertEqual(w["shown"], w["words"])            # a quote is never followed by "…"

    def test_the_public_app_never_shows_a_films_line(self):
        w = self.load(False)
        self.assertFalse(w["desktop"])
        self.assertEqual(w["words"], w["spirit"])
        quoted = {q.split("”")[0].strip("“").rstrip(".!") for q in w["quotes"]}
        for line in w["words"]:
            self.assertNotIn("“", line)
            self.assertNotIn(line.rstrip("…"), quoted)
        self.assertTrue(all(s.endswith("…") for s in w["shown"]))

    def test_lines_fit_the_status_line_and_are_plain_text(self):
        for desktop in (True, False):
            w = self.load(desktop)
            self.assertTrue(w["frozen"])
            self.assertGreaterEqual(len(w["words"]), 12)
            self.assertEqual(len(set(w["words"])), len(w["words"]))
            for line in w["words"]:
                self.assertLessEqual(len(line), 52, line)
                self.assertNotRegex(line, r"[<>&]|—")      # no markup, no em dashes
        w = self.load(False)
        self.assertEqual((w["plain"], w["ends"]), ("Suiting up…", "Done."))

    def test_every_page_with_waiting_words_loads_the_lines_first(self):
        for page, before in (("index.html", "main.js"), ("workspace.html", "workspace/ws-session.js")):
            html = (ROOT / "templates" / page).read_text(encoding="utf-8")
            self.assertIn("wait-words.js", html, page)
            self.assertLess(html.index("wait-words.js"), html.index(f"filename='{before}'"), page)
        for script in ("main.js", "look.js", "workspace/ws-session.js"):
            self.assertIn("VORMIR_WAIT", (ROOT / "static" / script).read_text(encoding="utf-8"), script)


if __name__ == "__main__":
    unittest.main()
