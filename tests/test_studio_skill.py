"""Helios' design studio (skills/studio, 2026-12-30): every page it built looked the same, because no design rules reached
it, and Vormir's copy of the studio had been stuck since November. No network: the studio is a small stand-in.

Run: python -m unittest tests.test_studio_skill
"""
import importlib.util
import io
import os
import subprocess
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import app as A  # noqa: E402

spec = importlib.util.spec_from_file_location("studio", ROOT / "skills" / "studio" / "scripts" / "studio.py")
ST = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ST)

THEMES_JS = 'window.RK_THEMES = [{"name": "sand", "mood": "sunny", "dark": false}, {"name": "deep", "mood": "night", "dark": true}, {"name": "first", "mood": "own", "dark": false}];'
LOOKS_JS = """(function () {
  var G = 'https://fonts.example/css2?family=';
  window.RK_TYPE_SETS = {
    warm: { label: 'Warm', display: 'Fraunces', text: 'Literata', mono: 'Geist Mono',
      mood: 'soft',
      href: G + 'Fraunces&family=Literata' },
    dev: { label: 'Dev', display: 'Space Grotesk', text: 'Inter', mono: 'Space Mono',
      mood: 'quirky',
      href: G + 'Space+Grotesk' }
  };
  window.RK_LOOKS = [
    { theme: 'sand', type: 'warm', hero: 'x', heroLabel: 'X' },
    { theme: 'deep', type: 'dev', hero: 'y', heroLabel: 'Y' },
    { theme: 'first', type: 'dev', hero: 'z', heroLabel: 'Z', studio: true }
  ];
})();"""
THEME = ':is(:root, :root *)[data-palette="%s"] {\n  --bg: %s;\n  --brand: #112233;\n  --spark: #FF7A45;\n}\n:is(:root, :root *)[data-palette="%s"] .ln-invert {\n  --bg: #000000;\n}\n'


class Studio(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        files = {"themes.js": THEMES_JS, "looks.js": LOOKS_JS, "tokens.css": ":root{--r:1}", "brand.css": ".ln-btn{}",
                 "themes.css": "/* all */\n" + "".join(THEME % (n, c, n) for n, c in (("sand", "#FFF4F0"), ("deep", "#020921"), ("first", "#F6F6FF"))),
                 "type-sets.css": '[data-type="warm"] {\n  --font-display: "Fraunces";\n}\n[data-type="dev"] {\n  --font-display: "Space Grotesk";\n}\n'}
        for name, text in files.items():
            (self.dir / name).write_text(text, encoding="utf-8")
        for name, to in (("STUDIO", self.dir), ("USED", self.dir / "used.json")):
            p = patch.object(ST, name, to)
            p.start()
            self.addCleanup(p.stop)

    def said(self, work, *args):
        out = io.StringIO()
        with redirect_stdout(out):
            work(*args)
        return out.getvalue()

    def test_the_looks_are_listed_without_the_studio_s_own(self):
        out = self.said(ST.show_looks)
        self.assertIn("sand: sunny. Light page #FFF4F0, button #112233, accent #FF7A45. Fonts warm: Fraunces with Literata", out)
        self.assertIn("deep: night. Dark page #020921", out)
        self.assertNotIn("\nfirst", out)

    def test_taking_one_gives_only_its_own_colours_and_fonts(self):
        out = self.said(ST.take, "sand", "", self.dir / "project")
        css = (self.dir / "project" / "studio.css").read_text(encoding="utf-8")
        for there in ("--r:1", ".ln-btn", "#FFF4F0", ".ln-invert", "Fraunces"):
            self.assertIn(there, css)
        for other in ("#020921", "Space Grotesk"):
            self.assertNotIn(other, css)
        self.assertIn('data-palette="sand" data-type="warm"', out)
        self.assertIn("https://fonts.example/css2?family=Fraunces&amp;family=Literata", out)
        self.assertIn("Space Grotesk", (self.said(ST.take, "sand", "dev", self.dir / "other"), (self.dir / "other" / "studio.css").read_text(encoding="utf-8"))[1])

    def test_a_look_used_lately_is_marked(self):
        self.said(ST.take, "sand", "", self.dir / "project")
        out = self.said(ST.show_looks)
        self.assertIn("sand (used lately: take another)", out)
        self.assertNotIn("deep (used", out)
        (self.dir / "used.json").write_text("broken", encoding="utf-8")
        self.assertNotIn("used lately", self.said(ST.show_looks))

    def test_what_is_not_there_is_said(self):
        for args in (("nothing", "", self.dir), ("sand", "nothing", self.dir)):
            with self.assertRaisesRegex(SystemExit, "There (is|are) no"):
                ST.take(*args)
        with patch.object(ST, "STUDIO", self.dir / "away"), self.assertRaisesRegex(SystemExit, "isn't on this PC yet"):
            ST.show_looks()

    def test_a_page_in_one_file(self):
        (self.dir / "studio.css").write_text("body{}", encoding="utf-8")
        (self.dir / "a.js").write_text('let x = "</script>";', encoding="utf-8")
        page = self.dir / "index.html"
        page.write_text('<link rel="stylesheet" href="https://fonts.example/a"><link rel="stylesheet" href="studio.css"><link rel="icon" href="i.svg">'
                        '<script src="a.js"></script><script defer src="a.js"></script><script src="../secret.js"></script>', encoding="utf-8")
        self.said(ST.pack, page)
        out = (self.dir / "index-one-file.html").read_text(encoding="utf-8")
        for there in ("https://fonts.example/a", "body{}", 'href="i.svg"', '<script>\nlet x = "<\\/script>";', '<script type="module">\nlet x', '<script src="../secret.js">'):
            self.assertIn(there, out)
        self.assertNotIn('src="a.js"', out)
        (self.dir / "a.js").write_text("export const x = 1;", encoding="utf-8")
        with self.assertRaisesRegex(SystemExit, "import or export"):
            ST.pack(page)

    @unittest.skipUnless(ST.edge(), "no Edge or Chrome here")
    def test_looking_at_a_page_finds_what_is_wrong(self):
        page = self.dir / "page.html"
        page.write_text('<meta name="viewport" content="width=device-width"><h1>Hello</h1><nav style="margin:0 -8px">At the edge</nav><div style="width:900px">wide</div><button style="height:20px">Go</button><button></button>', encoding="utf-8")
        out = self.said(lambda: self.assertEqual(ST.see(page), 1))
        self.assertIn("scrolls sideways", out)
        self.assertIn('too small to tap (20 px high): button "Go"', out)
        self.assertIn("no name for screen readers", out)
        self.assertEqual(out.count("stuck to the edge"), 1, "the phone only, and only the bar")
        pictures = [Path(line.split("wide): ")[1]) for line in out.splitlines() if "wide): " in line]
        self.assertEqual([p.read_bytes()[:4] for p in pictures], [b"\x89PNG"] * 2)
        page.write_text('<div style="margin:-12px 20px">Tight</div>', encoding="utf-8")
        self.assertIn("stuck to the top", self.said(ST.see, page))
        page.write_text("<h1>Hello</h1><p>Fine.</p>", encoding="utf-8")
        self.assertIn("Nothing was found", self.said(lambda: self.assertEqual(ST.see(page), 0)))


class HeliosIsTold(unittest.TestCase):
    def test_before_it_makes_anything_people_look_at(self):
        self.assertIn("read the studio skill first", A.AGY_CONNECTOR_NOTE)
        note = A.agy_skills_note()
        self.assertIn("- studio: ", note)
        self.assertIn("even when the request says nothing about looks", note)
        self.assertIn(str(A.SKILLS_DIR / "studio" / "SKILL.md"), note)


class TheCopy(unittest.TestCase):
    """Vormir's copy of the studio, against a repository on this disk."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.repo, self.cache = self.dir / "repo", self.dir / "cache" / "studio"
        self.repo.mkdir()
        self.git("init", "-q")
        self.write("one")
        for name, to in (("BRAND_REPO", self.repo.as_uri()), ("BRAND_CACHE_DIR", self.cache), ("_BRAND_STATE", {"checked": 0.0})):
            p = patch.object(A, name, to)
            p.start()
            self.addCleanup(p.stop)

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), "-c", "user.name=t", "-c", "user.email=t@example.com", *args], check=True, capture_output=True)

    def write(self, text):
        (self.repo / "looks.js").write_text(text, encoding="utf-8")
        self.git("add", ".")
        self.git("commit", "-qm", text)

    def now(self):
        A.refresh_brand_cache(force=True)
        return (self.cache / "looks.js").read_text(encoding="utf-8")

    def test_a_fetch_that_was_cut_off_does_not_stop_the_next_ones(self):
        self.assertEqual(self.now(), "one")
        self.write("two")
        left = [self.cache / ".git" / "shallow.lock", self.cache / ".git" / "objects" / "pack" / "tmp_pack_x"]
        for f in left:
            f.parent.mkdir(exist_ok=True)
            f.write_text("", encoding="utf-8")
        self.assertEqual(self.now(), "one", "another fetch may be busy")
        for f in left:
            os.utime(f, (time.time() - 2 * A.BRAND_FETCH_S,) * 2)
        self.assertEqual(self.now(), "two")
        self.assertFalse(any(f.exists() for f in left))

    def test_the_old_copy_stays_when_the_new_one_cannot_be_had(self):
        self.now()
        with patch.object(A, "BRAND_REPO", (self.dir / "nothing").as_uri()):
            self.assertEqual(self.now(), "one")
        other = self.dir / "other"
        self.repo.rename(other)
        self.repo = other
        self.write("moved")
        with patch.object(A, "BRAND_REPO", other.as_uri()):
            self.assertEqual(self.now(), "moved")
        self.assertEqual([p.name for p in self.cache.parent.iterdir()], ["studio"], "nothing left lying about")

    def test_a_slow_git_is_an_answer_not_a_crash(self):
        with patch.object(A._subprocess, "run", side_effect=subprocess.TimeoutExpired("git", 1)):
            self.assertEqual(A._brand_git("fetch").returncode, 124)

    def test_the_studio_s_own_files_do_not_take_the_place_of_vormir_s(self):
        """The studio has a fonts.css (for its page about fonts) and a themes.css (data-palette) since 2026-12-15."""
        palette = (ROOT / "tests" / "fixtures" / "brand_palette.css").read_text(encoding="utf-8")

        def fetch(dest):
            dest.mkdir()
            for name, text in (("fonts.css", ".ft-head{}"), ("themes.css", '[data-palette="sand"]{}'), ("palette.css", palette), ("README.md", "# Studio")):
                (dest / name).write_text(text, encoding="utf-8")
            return "abc"
        project = self.dir / "project"
        project.mkdir()
        _, kept, _, _ = A.install_brand_kit(project, fetch=fetch)
        self.assertEqual(kept, [])
        self.assertIn("@font-face", (project / "brand" / "fonts.css").read_text(encoding="utf-8"))
        css = (project / "brand" / "themes.css").read_text(encoding="utf-8")
        self.assertIn('[data-palette="sand"]', css)
        self.assertIn('data-soft="ice"', css)

    def test_a_project_does_not_get_the_big_originals(self):
        for name in ("a.png", "a.webp", "logo.png", "previews/x.png"):
            (self.dir / "kit" / name).parent.mkdir(parents=True, exist_ok=True)
            (self.dir / "kit" / name).write_bytes(b"x")
        self.assertEqual([rel for rel, _ in A._brand_files(self.dir / "kit", set())], ["a.webp", "logo.png"])


if __name__ == "__main__":
    unittest.main()
