"""Habit 9, always ready: one `agy acp` process answers every chat (helios_acp.py).

A real process speaks the real protocol here: tests/fake_acp_agent.py stands in for agy, so no model is asked
and nothing leaves the machine.
"""
import json
import os
import queue
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as A  # noqa: E402
import helios_acp  # noqa: E402
from helios_session import END  # noqa: E402

AGENT = Path(__file__).with_name("fake_acp_agent.py")
REAL_POPEN = subprocess.Popen       # the chat tests forbid `agy --print`; the stand-in still starts


class FakeAgy:
    """Starts tests/fake_acp_agent.py as Helios; reads what was asked of it from its log."""

    def __init__(self, root: Path):
        self.log = root / "agent.jsonl"
        self.killed = []

    def spawn(self):
        return REAL_POPEN([sys.executable, str(AGENT)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                stderr=subprocess.PIPE, text=True, encoding="utf-8", bufsize=1,
                                env={**os.environ, "FAKE_ACP_LOG": str(self.log)})

    def kill(self, proc):
        self.killed.append(proc.pid)
        proc.kill()
        proc.wait(10)

    def ops(self, op=None):
        if not self.log.exists():
            return []
        rows = [json.loads(line) for line in self.log.read_text(encoding="utf-8").splitlines()]
        return [r for r in rows if op is None or r["op"] == op]


def events(turn, timeout=15):
    """Everything a turn said, until it ended."""
    seen, ends, end = [], 0, time.monotonic() + timeout
    while ends < 2:
        tag, item = turn.lines.get(timeout=max(0.01, end - time.monotonic()))
        if item is END:
            ends += 1
        else:
            seen.append(json.loads(item))
    return seen


def text_of(evs):
    return "".join(e["step_update"].get("text_delta", "") for e in evs
                   if e.get("event") == "step_update" and e["step_update"]["step_type"] == "agent_response")


def result_of(evs):
    return next(e["result"] for e in evs if e.get("event") == "result")


class AlwaysReady(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.a, self.b = self.root / "chat-a", self.root / "chat-b"
        self.a.mkdir()
        self.b.mkdir()
        self.agy = FakeAgy(self.root)
        self.helios = helios_acp.Helios(self.agy.spawn, self.agy.kill)
        self.addCleanup(self.helios.stop)

    def ask(self, words, folder=None, conversation=None, model="gemini-4-hydrogen-high", mode="auto"):
        sid = self.helios.open(folder or self.a, conversation, model, mode)
        return sid, events(self.helios.prompt(sid, f"You are Vormir.\n{words}"))

    def test_a_reply_streams_and_ends_well(self):
        sid, evs = self.ask("hello")
        self.assertEqual(evs[0], {"event": "init", "conversation_id": sid})
        self.assertEqual(text_of(evs), "Answer: hello")
        self.assertEqual(result_of(evs), {"conversation_id": sid, "status": "SUCCESS", "usage": {"total_tokens": 42}})

    def test_every_chat_shares_one_process_and_a_new_one_opens_at_once(self):
        self.ask("one")
        begun = time.monotonic()
        sid = self.helios.open(self.b, None, "gemini-4-hydrogen-high", "auto")
        self.assertLess(time.monotonic() - begun, 0.5)
        self.assertEqual(len(self.agy.ops("start")), 1)
        self.assertEqual([r["cwd"] for r in self.agy.ops("new")], [str(self.a), str(self.b)])
        self.assertEqual(text_of(events(self.helios.prompt(sid, "two"))), "Answer: two")

    def test_a_chat_keeps_its_conversation_and_is_loaded_once(self):
        cid = "11111111-2222-3333-4444-555555555555"
        sid, evs = self.ask("again", conversation=cid)
        self.assertEqual(sid, cid)
        self.assertEqual(text_of(evs), "Answer: again")           # the past it told when loaded isn't this turn's
        self.ask("and again", conversation=cid)
        self.assertEqual([(r["sid"], r["cwd"]) for r in self.agy.ops("load")], [(cid, str(self.a))])
        self.assertEqual(self.agy.ops("new"), [])

    def test_a_chat_whose_folder_changed_is_loaded_there(self):
        cid = "11111111-2222-3333-4444-555555555555"
        self.ask("here", conversation=cid)
        self.ask("there", conversation=cid, folder=self.b)
        self.assertEqual([r["cwd"] for r in self.agy.ops("load")], [str(self.a), str(self.b)])
        self.assertEqual([r["sid"] for r in self.agy.ops("close")], [cid])

    def test_a_conversation_helios_lost_starts_anew(self):
        with self.assertLogs("vormir.helios", "WARNING"):
            sid, evs = self.ask("hi", conversation="gone-0000")
        self.assertNotEqual(sid, "gone-0000")
        self.assertEqual(text_of(evs), "Answer: hi")

    def test_a_conversation_that_failed_to_load_is_not_given_up(self):
        with self.assertRaises(helios_acp.AcpError):
            self.ask("hi", conversation="broken-0000")
        self.assertEqual(self.agy.ops("new"), [])

    def test_a_turn_that_ignores_stop_is_let_go_and_the_chat_goes_on(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        turn = self.helios.prompt(sid, "stuck")
        turn.lines.get(timeout=5)
        turn.lines.get(timeout=10)
        self.helios.cancel(sid)
        with patch.object(helios_acp, "BUSY_WAIT_S", 0.5), self.assertLogs("vormir.helios", "WARNING"):
            again = self.helios.open(self.a, sid, "gemini-4-hydrogen-high", "auto")
        self.assertEqual(again, sid)
        self.assertEqual(result_of(events(turn))["status"], "CANCELLED")
        self.assertEqual([r["sid"] for r in self.agy.ops("close")], [sid])
        self.assertEqual([r["sid"] for r in self.agy.ops("load")], [sid])
        self.assertEqual(text_of(events(self.helios.prompt(sid, "next"))), "Answer: next")

    def test_helios_that_ends_while_its_output_stays_open_is_seen_gone(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        begun = time.monotonic()
        res = result_of(events(self.helios.prompt(sid, "orphan"), timeout=6))
        self.assertEqual(res["status"], "ERROR")
        self.assertLess(time.monotonic() - begun, 5)
        self.assertIn("crashed", res["error"])

    def test_a_session_of_a_helios_started_again_is_opened_again(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        self.helios.kill()
        self.helios.start()
        with self.assertRaises(helios_acp.SessionGone):
            self.helios.prompt(sid, "hi")

    def test_preloading_leaves_a_busy_chat_alone(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        turn = self.helios.prompt(sid, "wait busy")
        self.helios.preload(self.a, sid)
        self.helios.preload(self.b, "11111111-2222-3333-4444-555555555555")
        self.assertEqual(text_of(events(turn)), "Answer: wait busy")
        self.assertEqual([r["sid"] for r in self.agy.ops("load")], ["11111111-2222-3333-4444-555555555555"])
        self.assertEqual(len(self.agy.ops("set_model")), 1)
        self.assertEqual(self.agy.ops("close"), [])

    def test_model_and_mode_are_set_only_when_they_change(self):
        sid, _ = self.ask("one")
        self.ask("two", conversation=sid)
        self.ask("three", conversation=sid, model="gemini-4-hydrogen-low", mode="plan")
        self.assertEqual([r["value"] for r in self.agy.ops("set_model")], ["gemini-4-hydrogen-high", "gemini-4-hydrogen-low"])
        self.assertEqual([r["value"] for r in self.agy.ops("set_mode")], ["auto", "plan"])

    def test_tools_read_as_before(self):
        _, evs = self.ask("tool and mcp")
        steps = [e["step_update"] for e in evs if e.get("event") == "step_update" and e["step_update"]["step_type"] == "tool"]
        self.assertEqual([(s["tool_name"], s["state"]) for s in steps],
                         [("run_command", "ACTIVE"), ("run_command", "DONE"),
                          ("mcp_vormir_desktop_read", "ACTIVE"), ("mcp_vormir_desktop_read", "DONE")])
        self.assertEqual(steps[0]["tool_info"]["parameters"], {"CommandLine": "echo hi"})   # known before it is shown
        self.assertEqual(steps[1]["tool_info"]["parameters"], {"CommandLine": "echo hi"})
        self.assertEqual(steps[1]["tool_info"]["output"], "hi")
        self.assertEqual(steps[3]["tool_info"]["parameters"], {"window": "Paint"})
        self.assertTrue(steps[3]["tool_info"]["failed"])
        self.assertGreaterEqual(steps[1]["duration_seconds"], 0)

    def test_a_stopped_turn_ends_at_once_and_the_chat_goes_on(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        turn = self.helios.prompt(sid, "slow")
        self.assertEqual(turn.lines.get(timeout=5)[0], "out")      # init
        json.loads(turn.lines.get(timeout=10)[1])                   # its command began
        begun = time.monotonic()
        self.helios.cancel(sid)
        self.assertEqual(result_of(events(turn))["status"], "CANCELLED")
        self.assertLess(time.monotonic() - begun, 3)
        self.assertEqual(text_of(events(self.helios.prompt(sid, "next"))), "Answer: next")
        self.assertEqual(len(self.agy.ops("start")), 1)

    def test_two_chats_work_at_the_same_time(self):
        s1 = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        s2 = self.helios.open(self.b, None, "gemini-4-hydrogen-high", "auto")
        begun = time.monotonic()
        t1, t2 = self.helios.prompt(s1, "wait one"), self.helios.prompt(s2, "wait two")
        self.assertEqual((text_of(events(t1)), text_of(events(t2))), ("Answer: wait one", "Answer: wait two"))
        self.assertLess(time.monotonic() - begun, 2.8)             # 1.5 s each, side by side

    def test_helios_that_stops_says_why_and_starts_again(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        res = result_of(events(self.helios.prompt(sid, "die")))
        self.assertEqual(res["status"], "ERROR")
        time.sleep(0.3)                                              # its stderr is read on a thread of its own
        self.assertFalse(self.helios.alive())
        _, evs = self.ask("hello again")
        self.assertEqual(text_of(evs), "Answer: hello again")
        self.assertEqual(len(self.agy.ops("start")), 2)

    def test_why_it_stopped_is_kept(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        events(self.helios.prompt(sid, "die"))
        for _ in range(50):
            if self.helios.err_tail:
                break
            time.sleep(0.05)
        self.assertIn("please sign in again", " ".join(self.helios.err_tail))

    def test_a_failed_prompt_says_its_error(self):
        _, evs = self.ask("fail")
        self.assertEqual(result_of(evs)["status"], "ERROR")
        self.assertEqual(result_of(evs)["error"], "quota reached")

    def test_helios_is_refused_when_it_asks_for_permission(self):
        with self.assertLogs("vormir.helios", "WARNING"):
            _, evs = self.ask("ask")
        self.assertEqual(text_of(evs), "Answer: ask")
        self.assertEqual(self.agy.ops("permission")[0]["answer"]["result"], {"outcome": {"outcome": "cancelled"}})

    def test_kill_ends_turns_and_their_commands(self):
        sid = self.helios.open(self.a, None, "gemini-4-hydrogen-high", "auto")
        turn = self.helios.prompt(sid, "byhand")
        turn.lines.get(timeout=5)
        turn.lines.get(timeout=10)
        self.helios.kill()
        self.assertEqual(result_of(events(turn))["status"], "ERROR")
        self.assertEqual(len(self.agy.killed), 1)
        self.assertFalse(self.helios.alive())

    def test_only_the_last_sessions_stay_loaded(self):
        folders = []
        for i in range(helios_acp.SESSIONS_MAX + 2):
            folder = self.root / f"c{i}"
            folder.mkdir()
            folders.append(folder)
            self.helios.open(folder, None, "gemini-4-hydrogen-high", "auto")
        self.assertEqual(len(self.agy.ops("close")), 2)
        self.assertEqual(len(self.helios._sessions), helios_acp.SESSIONS_MAX)

    def test_warm_pays_the_first_session_ahead(self):
        self.helios.warm(self.root)
        self.assertTrue(self.helios.ready())
        self.assertEqual(len(self.agy.ops("new")), 1)
        self.assertEqual(len(self.agy.ops("close")), 1)
        self.assertEqual(self.helios._sessions, {})

    def test_two_starts_at_once_make_one_process(self):
        threads = [threading.Thread(target=self.helios.start) for _ in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(15)
        self.assertEqual(len(self.agy.ops("start")), 1)
        self.assertTrue(self.helios.ready())


class ChatsWithAlwaysReadyHelios(unittest.TestCase):
    """Whole chat turns in the desktop app, through agy_producer."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.data = root / "data"
        self.data.mkdir()
        self.app = A.create_app({
            "TESTING": True, "BACKGROUND_THREADS": False, "CSRF_TOKENS": False, "SECRET_KEY": "acp-test-only",
            "DATABASE": str(root / "db"), "OUTPUTS_DIR": str(root / "out"), "DEPLOYMENTS_DIR": str(root / "deploy"),
            "SANDBOX_DIR": str(root / "sandbox"), "AGY_WORKSPACES_DIR": str(root / "agy_ws"),
            "UPLOADS_DIR": str(root / "uploads")})
        with self.app.app_context():
            A.init_db()
            db = A.get_db()
            db.execute("INSERT INTO users(id,username,password_hash,is_approved,is_admin,preferred_provider)"
                       " VALUES(1,'one@example.org','',1,1,'agy')")
            db.execute("INSERT INTO chats(id,user_id,name) VALUES(1,1,'Helios')")
            db.commit()
        self.agy = FakeAgy(root)
        self.helios = helios_acp.Helios(self.agy.spawn, self.agy.kill)
        self.addCleanup(self.helios.stop)
        for patcher in (patch.dict(os.environ, {"VORMIR_DESKTOP": "1", "VORMIR_DATA_DIR": str(self.data)}),
                        patch.object(A, "HELIOS", self.helios)):
            patcher.start()
            self.addCleanup(patcher.stop)

    def ask(self, message, stop=None, own_process=False, **args):
        patches = {"register_generation": stop or threading.Event(), "is_stopped": False, "release_generation": None,
                   "notify_user": None, "_redis_client": MagicMock(), "agy_binary": "/fake/agy",
                   "agy_models": list(A.AGY_FALLBACK_MODELS)}
        with self.app.app_context(), ExitStack() as stack:
            for name, value in patches.items():
                stack.enter_context(patch.object(A, name, return_value=value))
            popen = stack.enter_context(patch.object(subprocess, "Popen", side_effect=OSError("agy --print was asked")))
            evs = list(A.agy_producer(MagicMock(), {"chat_id": 1, "user_id": 1, "message": message, "mode": "develop",
                                                    "_query_id": "q", "_redis_url": "redis://x/0", **args}))
            self.assertEqual(popen.called, own_process)
            return evs

    def conversation(self):
        with self.app.app_context():
            return A.get_db().execute("SELECT agy_conversation_id FROM chats WHERE id = 1").fetchone()[0]

    def test_a_chat_is_answered_and_its_next_message_reuses_the_session(self):
        evs = self.ask("hello")
        self.assertEqual([e["text"] for e in evs if e["type"] == "message"], ["Answer: hello"])
        sid = self.conversation()
        self.assertTrue(sid)
        evs = self.ask("tool")
        self.assertEqual([e["name"] for e in evs if e["type"] == "tool_end"], ["run_command"])
        self.assertEqual(len(self.agy.ops("start")), 1)
        self.assertEqual(len(self.agy.ops("new")), 1)
        self.assertEqual(self.agy.ops("load"), [])
        self.assertTrue(self.agy.ops("prompt")[1]["sid"] == sid)

    def test_a_turn_is_timed_without_its_words(self):
        self.ask("tool secret words")
        rows = [json.loads(line) for line in (self.data / A.HELIOS_TIMES_FILE).read_text(encoding="utf-8").splitlines()]
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual((row["how"], row["status"], row["tools"], row["chat"]), ("always ready", "SUCCESS", 1, 1))
        self.assertLessEqual(row["ready_s"], row["first_step_s"])
        self.assertLessEqual(row["first_step_s"], row["done_s"])
        self.assertNotIn("secret", json.dumps(row))

    def test_a_stopped_reply_stops_in_helios_and_the_chat_goes_on(self):
        stop = threading.Event()
        threading.Timer(1.0, stop.set).start()
        evs = self.ask("slow", stop=stop)
        self.assertIn("cancelled", [e["type"] for e in evs])
        for _ in range(50):
            if self.agy.ops("cancelled"):
                break
            time.sleep(0.05)
        self.assertEqual(len(self.agy.ops("cancel")), 1)
        self.assertEqual([e["text"] for e in self.ask("after") if e["type"] == "message"], ["Answer: after"])
        self.assertEqual(len(self.agy.ops("start")), 1)

    def test_another_persons_message_is_answered_apart_from_the_chat(self):
        """A conversation Vormir holds with someone the user named: never in the chat's own conversation, in the
        mode that asks before commands and edits."""
        A._WHATSAPP_TALKS.clear()
        self.addCleanup(A._WHATSAPP_TALKS.clear)
        self.ask("hello")
        chats_own, new_before = self.conversation(), len(self.agy.ops("new"))
        evs = self.ask("hi there", via="whatsapp", whatsapp_with="Sam")
        self.assertEqual([e["text"] for e in evs if e["type"] == "message"], ["Answer: hi there"])
        self.assertEqual(len(self.agy.ops("new")), new_before + 1)          # a conversation of its own
        self.assertIn("default", [r["value"] for r in self.agy.ops("set_mode")])
        self.assertEqual(self.conversation(), chats_own)                     # the chat's stays the chat's
        sams = A._WHATSAPP_TALKS[(1, "Sam", False)]
        self.assertNotEqual(sams, chats_own)
        self.ask("and you?", via="whatsapp", whatsapp_with="Sam")
        self.assertEqual((len(self.agy.ops("new")), A._WHATSAPP_TALKS[(1, "Sam", False)]), (new_before + 1, sams))

    def test_any_tool_while_answering_another_person_ends_the_answer(self):
        A._WHATSAPP_TALKS.clear()
        self.addCleanup(A._WHATSAPP_TALKS.clear)
        self.ask("hi", via="whatsapp", whatsapp_with="Sam")
        for words in ("tool please", "mcp please", "says first, then a tool"):
            killed = len(self.agy.killed)
            evs = self.ask(words, via="whatsapp", whatsapp_with="Sam")
            self.assertTrue(any("Stopped" in (e.get("message") or "") for e in evs if e["type"] == "error"), words)
            # Nothing of it is an answer to them: not the words before the tool, and not why it stopped.
            self.assertFalse(any(e["type"] == "message" for e in evs), words)
            self.assertEqual(len(self.agy.killed), killed + 1, words)
            self.assertNotIn((1, "Sam", False), A._WHATSAPP_TALKS, words)           # the next answer begins fresh
        # The user's own chat may use tools as ever.
        evs = self.ask("tool please")
        self.assertEqual([e["text"] for e in evs if e["type"] == "message"], ["Answer: tool please"])

    def test_another_persons_picture_is_looked_at_and_nothing_else_is(self):
        """Sam sends a photo on WhatsApp: Helios may open that copy, staged for this message, and nothing else."""
        A._WHATSAPP_TALKS.clear()
        self.addCleanup(A._WHATSAPP_TALKS.clear)
        def attach(name, mime="image/png"):
            with self.app.app_context():
                (A._uploads_dir(1, 1) / name).write_bytes(b"\x89PNG....")
                db = A.get_db()
                aid = db.execute("INSERT INTO attachments (chat_id, user_id, stored_name, original_name, mime_type, size_bytes)"
                                 " VALUES (1, 1, ?, ?, ?, 8)", (name, name, mime)).lastrowid
                db.commit()
                return aid
        evs = self.ask("picture cat.png", via="whatsapp", whatsapp_with="Sam", attachment_ids=[attach("cat.png")])
        self.assertEqual([e["text"] for e in evs if e["type"] == "message"], ["Answer: picture cat.png"])
        self.assertFalse([e for e in evs if e["type"] == "error"])
        # Not a picture of this message: one from before, another file, a path out of attachments/, a file not a picture.
        for words, ids in (("picture cat.png", []), ("picture dog.png", [attach("cat2.png")]), ("picture ../cat3.png", [attach("cat3.png")]),
                           ("picture C:/Windows/win.ini", [attach("cat4.png")]), ("picture notes.txt", [attach("notes.txt", "text/plain")])):
            evs = self.ask(words, via="whatsapp", whatsapp_with="Sam", attachment_ids=ids)
            self.assertTrue(any("Stopped" in (e.get("message") or "") for e in evs if e["type"] == "error"), words)
            self.assertFalse(any(e["type"] == "message" for e in evs), words)

    def test_a_command_that_goes_round_the_rules_ends_helios(self):
        evs = self.ask("byhand")
        self.assertTrue(any("Stopped" in (e.get("message") or "") for e in evs if e["type"] == "error"))
        self.assertEqual(len(self.agy.killed), 1)
        self.assertEqual([e["text"] for e in self.ask("next") if e["type"] == "message"], ["Answer: next"])

    def test_helios_that_died_is_started_again_for_the_message(self):
        self.ask("hello")
        self.helios._proc.kill()
        self.helios._proc.wait(10)
        time.sleep(0.3)
        self.assertEqual([e["text"] for e in self.ask("again") if e["type"] == "message"], ["Answer: again"])
        self.assertEqual(len(self.agy.ops("start")), 2)
        self.assertEqual(len(self.agy.ops("load")), 1)             # the chat's conversation is picked up again

    def test_a_task_in_vormirs_own_windows_keeps_its_own_process(self):
        with self.app.app_context():
            self.assertTrue(A.agy_acp())
            A.get_db().execute("UPDATE chats SET own_windows = 1 WHERE id = 1")
            A.get_db().commit()
        evs = self.ask("hello", own_process=True)                    # it asks for `agy --print`, not this Helios
        self.assertIn("agy --print was asked", " ".join(e.get("message") or "" for e in evs if e["type"] == "error"))
        self.assertEqual(self.agy.ops("prompt"), [])

    def test_opening_a_chat_loads_its_conversation_ahead(self):
        self.ask("hello")
        sid = self.conversation()
        self.helios.stop()
        with self.app.app_context():
            self.assertTrue(A.agy_warm_up(A.get_db(), 1, 1, "develop"))
        for _ in range(100):
            if self.agy.ops("load"):
                break
            time.sleep(0.05)
        self.assertEqual([r["sid"] for r in self.agy.ops("load")], [sid])

    # --- habit 6: small thinking for small steps ---------------------------------------------------

    def models_set(self):
        return [r["value"] for r in self.agy.ops("set_model")]

    def route_of(self, evs):
        return next(e for e in evs if e["type"] == "route")

    def test_helios_thinks_as_much_as_each_message_needs(self):
        light = self.route_of(self.ask("hi"))
        deep = self.route_of(self.ask("why does this crash: Traceback (most recent call last)"))
        balanced = self.route_of(self.ask("open whatsapp and send me a message"))
        # hard work thinks at medium too: measured, medium beat high on it (high over-explores)
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-low", "gemini-4-hydrogen-medium"])
        self.assertEqual([r["model"] for r in (light, deep, balanced)],
                         ["gemini-4-hydrogen-low", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-medium"])
        self.assertIn("light thinking", light["reason"])
        self.assertIn("a pasted error", deep["reason"])
        self.assertIn("balanced thinking", balanced["reason"])

    def test_a_whatsapp_conversation_answers_with_light_thinking(self):
        """A chat on WhatsApp wants a quick, short answer, whatever the message looks like."""
        evs = self.ask("why does this crash: Traceback (most recent call last)", via="whatsapp")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-low"])
        self.assertIn("a WhatsApp conversation", self.route_of(evs)["reason"])

    def test_the_users_model_family_is_kept(self):
        with self.app.app_context():
            A.get_db().execute("UPDATE users SET preferred_model='gemini-helium-xhigh' WHERE id=1")
            A.get_db().commit()
        with patch.object(A, "AGY_FALLBACK_MODELS", A.AGY_FALLBACK_MODELS + ("gemini-helium-low", "gemini-helium-xhigh")):
            self.ask("hi")
        self.assertEqual(self.models_set(), ["gemini-helium-low"])

    def test_a_level_not_offered_leaves_the_users_model(self):
        with patch.object(A, "AGY_FALLBACK_MODELS", ("gemini-4-hydrogen-high",)):
            evs = self.ask("hi")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-high"])
        self.assertIn("isn't offered", self.route_of(evs)["reason"])

    def test_thinking_fixed_by_the_user_is_kept(self):
        with self.app.app_context():
            A.get_db().execute("UPDATE users SET helios_thinking='fixed', preferred_model='gemini-4-hydrogen-xhigh' WHERE id=1")
            A.get_db().commit()
        evs = self.ask("hi")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-xhigh"])
        self.assertIn("fixed", self.route_of(evs)["reason"])

    def test_a_follow_up_continues_at_the_same_depth(self):
        self.ask("why does this crash: Traceback (most recent call last)")
        evs = self.ask("yes do it")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-medium"])     # no change, so no second set
        self.assertIn("follow-up", self.route_of(evs)["reason"])

    def test_a_complaint_is_never_thought_about_less(self):
        """Seen on 30 December: "can't you read the instructions ... must match" was sorted as light reading."""
        self.ask("open the course page and write the code for assignment 3")
        evs = self.ask("bro cant even you read the assignment instructions, read the file again, the output must match the actual output")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-medium"])
        self.assertNotIn("light thinking", self.route_of(evs)["reason"])
        fresh = self.ask("open the page, read the instructions and write the code in the editor")
        self.assertIn("reading that leads to work", self.route_of(fresh)["reason"])
        light = self.ask("please summarize this article for me: " + "words " * 30)
        self.assertIn("light thinking", self.route_of(light)["reason"], "reading by itself stays light")

    def test_a_reply_that_waits_for_the_internet_says_so(self):
        there = iter([True, False, False, True])
        watch = A._NetWatch(lambda: next(there))
        said = []
        with patch.object(A, "HELIOS_NET_EVERY_S", 0), patch.object(A._NetWatch, "reached", False):
            self.assertIsNone(watch.say(1), "a short silence is only thinking")
            self.assertEqual(watch._asked, 0.0)
            for _ in range(40):
                said.append(watch.say(A.HELIOS_QUIET_S + 1))
                time.sleep(0.01)
                if said[-1] and "is back" in said[-1]:
                    break
        self.assertEqual([s for s in said if s], [A.HELIOS_NO_NET, "The internet is back; Helios goes on…"], "said once each")
        self.assertGreater(watch.away_in_all(), 0)

    def test_a_look_from_before_helios_spoke_again_is_forgotten(self):
        """And where nothing was ever reached from here, it may only be a proxy that isn't seen."""
        watch = A._NetWatch(lambda: False)
        with patch.object(A, "HELIOS_NET_EVERY_S", 0), patch.object(A._NetWatch, "reached", False):
            watch._look(0)
            watch.back()
            self.assertIsNone(watch.say(1))
            self.assertIsNone(watch.away_since)
            watch._look(watch._spell)
            self.assertEqual(watch.say(1), A.HELIOS_MAYBE_NO_NET)

    def test_the_internet_is_looked_for_without_sending_anything(self):
        with patch.object(A.urllib.request, "getproxies", return_value={}):
            with patch.object(A.socket, "create_connection", side_effect=OSError("no such host")):
                self.assertFalse(A._internet_there())
            with patch.object(A.socket, "create_connection") as opened:
                self.assertTrue(A._internet_there())
            opened.return_value.close.assert_called_once_with()
            opened.return_value.sendall.assert_not_called()
        with patch.object(A.urllib.request, "getproxies", return_value={"https": "http://proxy:8080"}):
            self.assertTrue(A._internet_there(), "behind a proxy it can't be told")

    def test_trying_again_after_an_answer_that_failed_thinks_deeply(self):
        self.ask("hi")
        self.ask("note this failure")                     # the stand-in Helios fails it; the sort says everyday work
        self.ask("again")
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-low", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-high"])

    def test_trying_again_after_helios_could_not_start_thinks_deeply(self):
        with patch.object(A, "_helios_turn", side_effect=RuntimeError("it closed as soon as it started")):
            evs = self.ask("hi")
        self.assertTrue(any(e["type"] == "error" for e in evs))
        self.assertIn("deep thinking", self.route_of(self.ask("again"))["reason"])
        self.assertEqual(self.models_set(), ["gemini-4-hydrogen-high"])

    def test_a_failure_before_thinking_was_fixed_is_forgotten(self):
        self.ask("note this failure")
        with self.app.app_context():
            A.get_db().execute("UPDATE users SET helios_thinking='fixed' WHERE id=1")
            A.get_db().commit()
        self.ask("hi")
        with self.app.app_context():
            A.get_db().execute("UPDATE users SET helios_thinking=NULL WHERE id=1")
            A.get_db().commit()
        self.assertNotIn("didn't finish", self.route_of(self.ask("again"))["reason"])
        self.assertEqual(self.models_set()[-1], "gemini-4-hydrogen-medium")     # everyday depth, not deep

    def test_the_stopwatch_says_how_it_thought(self):
        self.ask("hi")
        with self.app.app_context():
            A.get_db().execute("UPDATE users SET helios_thinking='fixed' WHERE id=1")
            A.get_db().commit()
        self.ask("hi")
        rows = [json.loads(line) for line in (self.data / A.HELIOS_TIMES_FILE).read_text(encoding="utf-8").splitlines()]
        self.assertEqual([(r["model"], r["thinking"]) for r in rows],
                         [("gemini-4-hydrogen-low", "auto: swift"), ("gemini-4-hydrogen-high", "fixed")])

    def test_thinking_is_set_in_preferences_and_shown(self):
        client = self.app.test_client()
        with client.session_transaction() as s:
            s["user_id"] = 1
        with patch.object(A, "agy_models", return_value=list(A.AGY_FALLBACK_MODELS)):
            self.assertEqual(client.get("/api/me").json["helios_thinking"], "auto")
            self.assertEqual(client.post("/api/me/preferences", json={"helios_thinking": "fixed"}).status_code, 200)
            self.assertEqual(client.get("/api/me").json["helios_thinking"], "fixed")
            self.assertEqual(client.post("/api/me/preferences", json={"helios_thinking": "sometimes"}).status_code, 400)
            self.assertEqual(client.post("/api/me/preferences", json={"helios_thinking": "auto"}).status_code, 200)
            self.assertEqual(client.get("/api/me").json["helios_thinking"], "auto")
        with self.app.app_context():
            self.assertIsNone(A.get_db().execute("SELECT helios_thinking FROM users WHERE id=1").fetchone()[0])

    def test_it_can_be_switched_off(self):
        with patch.dict(os.environ, {"VORMIR_AGY_ACP": "0"}), self.app.app_context():
            self.assertFalse(A.agy_acp())
        with patch.dict(os.environ, {"VORMIR_DESKTOP": "0"}), self.app.app_context():
            self.assertFalse(A.agy_acp())


if __name__ == "__main__":
    unittest.main()
