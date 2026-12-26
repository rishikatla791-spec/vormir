"""deploy/vercel_landing.py: the landing pages as static sites, their buttons leading to the app."""
import importlib.util
import unittest
from pathlib import Path

_spec = importlib.util.spec_from_file_location(
    "vercel_landing", Path(__file__).resolve().parent.parent / "deploy" / "vercel_landing.py")
VL = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(VL)


class Links(unittest.TestCase):
    def test_links_into_the_app_go_to_the_apps_address(self):
        html = ('<a href="/auth/register">Get started</a><a href="/auth/login">Sign in</a>'
                '<a href="/welcome">Crimson</a>')
        out = VL.to_app(html, "https://app.vormir.space/")
        self.assertIn('href="https://app.vormir.space/auth/register"', out)
        self.assertIn('href="https://app.vormir.space/auth/login"', out)
        self.assertIn('href="https://app.vormir.space/welcome"', out)
        self.assertEqual(VL.APP_LINK.findall(out), [])

    def test_the_pages_own_files_anchors_and_outside_links_stay(self):
        html = ('<link href="/static/landing/app.css"><a href="#features">x</a>'
                '<a href="https://github.com/x">y</a><use href="#i-arrow"/>')
        self.assertEqual(VL.to_app(html, "https://app.vormir.space"), html)


class Headers(unittest.TestCase):
    def test_cloudflare_gets_the_same_headers(self):
        text = VL.cloudflare_headers([{"source": "/(.*)", "headers": [
            {"key": "X-Frame-Options", "value": "DENY"},
            {"key": "Content-Security-Policy", "value": "default-src 'self'"}]}])
        self.assertEqual(text, "/*\n  X-Frame-Options: DENY\n  Content-Security-Policy: default-src 'self'\n")


if __name__ == "__main__":
    unittest.main()
