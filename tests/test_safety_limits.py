"""Limits that keep one bad input from breaking Vormir (part 1 fixes, 2026-12-21): widget state paths, message size,
Office files, a busy database at the end of a turn, Gemini's busy mark, and Docker being away.

Run: python -m unittest tests.test_safety_limits
"""
import sqlite3
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402


class WidgetPaths(unittest.TestCase):
    def test_an_index_far_past_the_end_is_refused_at_once(self):
        start = time.monotonic()
        with self.assertRaises(ValueError):
            A._set_path({}, "/a/100000000/b", 1)
        self.assertLess(time.monotonic() - start, 0.5)

    def test_a_widget_operation_with_a_huge_index_is_reported_and_changes_nothing(self):
        spec = {"type": "Card", "props": {}, "children": []}
        _, state, _, errors = A._apply_ui_ops(spec, {"a": []}, [{"op": "set", "path": "/a/100000000/b", "value": 1}], "dark")
        self.assertEqual(state, {"a": []})
        self.assertEqual(len(errors), 1)

    def test_ordinary_paths_still_work(self):
        self.assertEqual(A._set_path({}, "/items/0/name", "x"), {"items": [{"name": "x"}]})
        self.assertEqual(A._set_path({"a": [1]}, "/a/1", 2), {"a": [1, 2]})
        self.assertEqual(A._set_path({"a": [1, 2]}, "/a/0", 9), {"a": [9, 2]})
        self.assertEqual(A._set_path({"a": [1, 2]}, "/a/-", 3), {"a": [1, 2, 3]})
        self.assertEqual(A._set_path({"a": [1, 2]}, "/a/0", A._DELETE), {"a": [2]})
        self.assertEqual(A._get_path({"a": [{"b": 5}]}, "/a/0/b"), 5)

    def test_too_deep_a_path_is_refused(self):
        with self.assertRaises(ValueError):
            A._set_path({}, "/x" * (A.UI_PATH_DEPTH_MAX + 1), 1)
        self.assertEqual(A._genui_stale_figures({"type": "Card", "props": {}}, [{"op": "set", "path": "/x" * 99}]), [])

    def test_a_digit_that_isnt_a_number_is_a_name(self):
        self.assertEqual(A._set_path({"a": {}}, "/a/\u00b2", 1), {"a": {"\u00b2": 1}})


class App(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.app = A.create_app({"TESTING": True, "BACKGROUND_THREADS": False, "SECRET_KEY": "limits-test-only",
                                 "CSRF_TOKENS": False, "DATABASE": str(self.root / "db.sqlite"),
                                 "OUTPUTS_DIR": str(self.root / "out"), "DEPLOYMENTS_DIR": str(self.root / "deploy"),
                                 "SANDBOX_DIR": str(self.root / "sandbox")})


class MessageSize(App):
    def text(self, value):
        with self.app.app_context():
            message, refused = A._message_text(value)
            return message, (refused[1] if refused else None)

    def test_a_long_message_is_refused_with_a_reason(self):
        self.assertEqual(self.text("x" * (A.MESSAGE_MAX_CHARS + 1)), (None, 413))
        with self.app.app_context():
            _, (response, _) = A._message_text("x" * (A.MESSAGE_MAX_CHARS + 1))
            self.assertIn("Attach it as a file", response.get_json()["error"])

    def test_ordinary_messages_pass_and_are_trimmed(self):
        self.assertEqual(self.text("  hello  "), ("hello", None))
        self.assertEqual(self.text("y" * A.MESSAGE_MAX_CHARS), ("y" * A.MESSAGE_MAX_CHARS, None))
        self.assertEqual(self.text(None), ("", None))

    def test_a_message_that_isnt_text_is_refused_not_a_crash(self):
        self.assertEqual(self.text(42), (None, 400))
        self.assertEqual(self.text(["a"]), (None, 400))


class OfficeFiles(unittest.TestCase):
    def test_a_powerpoint_that_would_unpack_too_big_is_not_opened(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "deck.pptx"
            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("ppt/slides/slide1.xml", "0" * 5000)
            with patch.object(A, "DOC_TOTAL_MAX", 1000), patch.object(A, "_read_pptx") as read:
                self.assertIsNone(A.document_text(path))
                read.assert_not_called()

    def test_a_powerpoint_with_too_many_parts_is_not_opened(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "deck.pptx"
            with zipfile.ZipFile(path, "w") as zf:
                for i in range(5):
                    zf.writestr(f"p{i}.xml", "x")
            with patch.object(A, "DOC_MEMBERS_MAX", 3), patch.object(A, "_read_pptx") as read:
                self.assertIsNone(A.document_text(path))
                read.assert_not_called()

    def test_a_small_powerpoint_is_still_read(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "deck.pptx"
            with zipfile.ZipFile(path, "w") as zf:
                zf.writestr("ppt/slides/slide1.xml", "<x/>")
            with patch.object(A, "_read_pptx", return_value="Slide 1: Hello") as read:
                self.assertEqual(A.document_text(path), "Slide 1: Hello")
                read.assert_called_once()


class BusyDatabaseAtTheEnd(App):
    def test_the_chat_is_freed_even_when_the_database_is_locked(self):
        locked = MagicMock()
        locked.execute.side_effect = sqlite3.OperationalError("database is locked")
        build = MagicMock(evidence={})
        with self.app.app_context(), \
                patch.object(A, "is_build_task", return_value=True), \
                patch.object(A, "BuildRun", return_value=build), \
                patch.object(A, "_generate_turn", return_value=iter([{"type": "status", "text": "…"}])), \
                patch.object(A, "release_generation") as release:
            gen = A.gemini_producer(MagicMock(), {"chat_id": 3, "user_id": 1, "_query_id": "q1",
                                                  "message": "build me an app", "mode": "develop"})
            with patch.object(A, "get_db", return_value=locked):
                self.assertEqual([e["type"] for e in gen], ["status"])
            release.assert_called_once_with(3, "q1", None)


class GeminiBusyMark(unittest.TestCase):
    def test_a_turn_that_waited_tries_again_and_the_mark_stays_for_the_others(self):
        manager = A.KeyManager()
        manager.block_model("m", 120)
        self.assertIsNone(manager.first_available(["k1"], "m"))
        self.assertEqual(manager.first_available(["k1"], "m", past_busy=True), 0)
        self.assertTrue(manager.is_model_blocked("m"), "the other turns still keep off it")

    def test_turns_never_wipe_the_shared_mark(self):
        source = Path(A.__file__).read_text(encoding="utf-8")
        start = source.index("def _generate_turn(")
        end = source.index("\ndef ", start + 10)
        self.assertNotIn("clear_model_block", source[start:end])


class DockerAway(unittest.TestCase):
    def test_docker_being_away_is_said_once_not_every_time(self):
        import docker
        A._DOCKER_DOWN[0] = False
        self.addCleanup(lambda: A._DOCKER_DOWN.__setitem__(0, False))
        with patch.object(docker, "from_env", side_effect=docker.errors.DockerException("no pipe")), \
                self.assertLogs(A.logger, "WARNING") as said:
            for _ in range(3):
                with self.assertRaises(A.SandboxUnavailable):
                    A._docker()
            A.logger.warning("end")
        self.assertEqual(sum("Docker is not reachable" in line for line in said.output), 1)

    def test_a_deleted_chat_with_docker_away_is_not_a_warning_each_time(self):
        with patch.object(A, "_docker", side_effect=A.SandboxUnavailable("x", "y", "z")), \
                patch.object(A, "_remove_folders", return_value=True), \
                self.assertLogs(A.logger, "WARNING") as said:
            self.assertFalse(A._remove_chat_files(1, 2))
            A.logger.warning("end")
        self.assertEqual(said.output, ["WARNING:vormir:end"])


if __name__ == "__main__":
    unittest.main()
