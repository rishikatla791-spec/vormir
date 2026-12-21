"""Helios always ready: one `agy acp` process answers every chat (habit 9 of teaching Vormir).

Started afresh for a chat, agy needs 16 to 20 seconds before its first answer: it loads its servers and tools
each time. In ACP mode (the Agent Client Protocol: JSON-RPC, one message a line on stdin and stdout) one process
stays up for all chats. Measured on 2026-12-21: the process is ready in 0.3 s; its first session takes about 3 s,
paid once when Vormir starts (warm); every later session opens in 0.03 to 0.08 s, in any folder. A chat's
conversation is resumed by its id (session/load, also the ones `agy --print` started), several chats work at the
same time, and one turn can be stopped (session/cancel) without touching the others.

Its events are turned into the lines `agy --output-format stream-json` prints (init, step_update, result), so the
turn in app.py reads both the same way. A task in Vormir's own Windows keeps its own process (helios_session.py):
its tools are those of that session, set by the process's environment.
"""
from __future__ import annotations

import json
import logging
import queue
import subprocess
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable

from helios_session import END, ERR_TAIL

logger = logging.getLogger("vormir.helios")

PROTOCOL_VERSION = 1
START_TIMEOUT_S = 30        # initialize
OPEN_TIMEOUT_S = 60         # session/new or session/load: the first one loads Helios's tools
SET_TIMEOUT_S = 15          # set_mode, set_model, close
CLOSE_WAIT_S = 5
BUSY_WAIT_S = 5             # a stopped turn still ending in a session gets this long before the next one
SESSIONS_MAX = 8            # open sessions kept loaded; the least recently used one is closed past this
WHY_LINES = 3               # stderr lines that say why the process stopped
# How a prompt ended (ACP stopReason) as `agy --print` says it. A reply cut short still is the reply.
STATUS_OF = {"end_turn": "SUCCESS", "max_tokens": "SUCCESS", "max_turn_requests": "SUCCESS",
             "cancelled": "CANCELLED", "refusal": "REFUSED"}
DONE_STATES = ("completed", "failed")
MCP_CALL = "call_mcp_tool"   # agy's name for a call to a tool server: the real name is inside


NOT_FOUND = -32002          # agy's code for a conversation it doesn't have ("Session not found")


class AcpError(RuntimeError):
    """Helios couldn't do what was asked: the message says why."""

    def __init__(self, message: str, code: int | None = None):
        super().__init__(message)
        self.code = code


class SessionGone(AcpError):
    """The session was opened in a Helios that has since been started again: open it once more."""


class Turn:
    """One prompt under way. `lines` holds ("out", line) in the shape `agy --print` writes, then END twice."""

    def __init__(self, session_id: str):
        self.session_id = session_id
        self.lines: queue.Queue = queue.Queue()
        self.begun = time.monotonic()
        self.done = threading.Event()
        self._tools: dict[str, float | None] = {}      # tool call id -> when it began; None once done
        self._seen: dict[str, float] = {}               # tool call id -> when it was first heard of

    def put(self, event: dict) -> None:
        self.lines.put(("out", json.dumps(event)))

    def end(self) -> None:
        self.lines.put(("out", END))
        self.lines.put(("err", END))
        self.done.set()


def _text(content) -> str:
    if isinstance(content, dict):
        return str(content.get("text") or "")
    if isinstance(content, list):
        return "".join(_text(part.get("content") if isinstance(part, dict) and "content" in part else part)
                       for part in content)
    return ""


def tool_of(update: dict) -> tuple[str, dict]:
    """The tool's name and inputs as `agy --print` gives them. A tool server's tool comes as call_mcp_tool with
    the real name inside, and is named mcp_<server>_<tool> as before."""
    name = str(update.get("name") or "")
    params = update.get("rawInput") or update.get("args") or {}
    params = params if isinstance(params, dict) else {}
    if name == MCP_CALL:
        args = params.get("Arguments")
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except ValueError:
                args = {"input": args}
        return f"mcp_{params.get('ServerName') or 'server'}_{params.get('ToolName') or 'tool'}", \
            args if isinstance(args, dict) else {}
    return name or str(update.get("title") or "tool"), params


def output_of(update: dict) -> str:
    raw = update.get("rawOutput")
    if isinstance(raw, dict):
        return str(raw.get("output") or raw.get("error") or json.dumps(raw))
    if isinstance(raw, str):
        return raw
    return _text(update.get("content"))


class Helios:
    """The one `agy acp` process. spawn() starts it (stdin, stdout and stderr pipes, text); kill(proc) ends it
    and what it started."""

    def __init__(self, spawn: Callable[[], subprocess.Popen], kill: Callable[[subprocess.Popen], None]):
        self._spawn, self._kill = spawn, kill
        self._lock = threading.RLock()          # the process, the ids and what waits on them
        self._start_lock = threading.Lock()     # held until the process has answered initialize
        self._ready = False
        self._open_lock = threading.Lock()      # one session opened at a time: no session is loaded twice
        self._write_lock = threading.Lock()
        self._proc: subprocess.Popen | None = None
        self._next_id = 0
        self._waiting: dict[int, queue.Queue] = {}
        self._prompts: dict[int, Turn] = {}     # request id of a session/prompt -> its turn
        self._turns: dict[str, Turn] = {}       # session id -> the turn under way in it
        self._sessions: OrderedDict[str, dict] = OrderedDict()   # loaded sessions: cwd, mode, model
        self.err_tail: deque[str] = deque(maxlen=ERR_TAIL)

    # The process -----------------------------------------------------------------------------------------
    def alive(self) -> bool:
        with self._lock:
            return self._proc is not None and self._proc.poll() is None

    def ready(self) -> bool:
        with self._lock:
            return self._ready and self.alive()

    def start(self) -> None:
        """Start the process unless it runs and has answered. Raises AcpError when it doesn't come up."""
        with self._start_lock:
            with self._lock:
                if self._ready and self.alive():
                    return
                if self._proc is not None:
                    self._gone(self._proc, "Helios stopped")
                self.err_tail.clear()
                proc = self._spawn()
                self._proc, self._ready = proc, False
                for stream, read in ((proc.stdout, self._read_out), (proc.stderr, self._read_err)):
                    threading.Thread(target=read, args=(proc, stream), daemon=True).start()
                threading.Thread(target=self._watch, args=(proc,), daemon=True).start()
            try:
                self._request("initialize", {"protocolVersion": PROTOCOL_VERSION, "clientCapabilities": {}},
                              START_TIMEOUT_S)
            except AcpError:
                self.kill()
                raise
            with self._lock:
                self._ready = self._proc is proc

    def kill(self) -> None:
        """End the process now, and with it every turn and what its commands still run."""
        with self._lock:
            proc, self._proc, self._ready = self._proc, None, False
            if proc is not None:
                self._fail_all(self._why("Helios was stopped"))
        if proc is not None:
            self._kill(proc)

    def stop(self) -> None:
        """Close it quietly (Vormir is closing): it ends when its input closes."""
        with self._lock:
            proc, self._proc, self._ready = self._proc, None, False
            if proc is not None:
                self._fail_all("Vormir is closing")
        if proc is None:
            return
        try:
            proc.stdin.close()
            proc.wait(timeout=CLOSE_WAIT_S)
        except (OSError, ValueError, subprocess.TimeoutExpired):
            self._kill(proc)

    # Sessions --------------------------------------------------------------------------------------------
    def open(self, cwd, conversation_id: str | None, model: str, mode: str) -> str:
        """The session of a chat, ready: its conversation resumed when it has one, working in cwd, with this
        model and mode. Returns its id, which is the conversation's from then on."""
        self.start()
        cwd = str(cwd)
        with self._open_lock:
            if conversation_id:
                self._settle(conversation_id)
            sid = self._session_for(cwd, conversation_id)
            info = self._sessions[sid]
            if info.get("mode") != mode:
                self._request("session/set_mode", {"sessionId": sid, "modeId": mode}, SET_TIMEOUT_S)
                info["mode"] = mode
            if info.get("model") != model:          # the model id carries its thinking level (…-low, …-high)
                self._request("session/set_model", {"sessionId": sid, "modelId": model}, SET_TIMEOUT_S)
                info["model"] = model
            self._sessions.move_to_end(sid)
            self._trim()
            return sid

    def preload(self, cwd, conversation_id: str) -> None:
        """Load a chat's conversation ahead of its next message (the chat was opened). Leaves a session that is
        loaded, or busy with a turn, as it is."""
        self.start()
        with self._open_lock:
            if conversation_id not in self._sessions:
                self._session_for(str(cwd), conversation_id)
                self._trim()

    def _settle(self, sid: str) -> None:
        """A stopped turn may still be ending in this session: it gets BUSY_WAIT_S. One that doesn't end is let
        go, and its session closed (it is loaded again, fresh); a Helios that can't even close it is ended."""
        with self._lock:
            before = self._turns.get(sid)
        if before is None or before.done.wait(BUSY_WAIT_S):
            return
        logger.warning("Helios's last turn in %s didn't stop: its session is closed and opened again", sid)
        with self._lock:
            if self._turns.get(sid) is before:
                del self._turns[sid]
            for rid, turn in list(self._prompts.items()):
                if turn is before:
                    del self._prompts[rid]
        self._finish(before, {"result": {"stopReason": "cancelled"}})
        self._sessions.pop(sid, None)
        try:
            self._request("session/close", {"sessionId": sid}, SET_TIMEOUT_S)
        except AcpError as exc:
            logger.warning("Helios couldn't close %s either (%s): it is started again", sid, exc)
            self.kill()
            self.start()

    def _session_for(self, cwd: str, conversation_id: str | None) -> str:
        info = self._sessions.get(conversation_id) if conversation_id else None
        if info is not None and info["cwd"] == cwd:
            return conversation_id
        if info is not None:                        # the chat's folder changed: load it again there
            self._close(conversation_id)
        if conversation_id:
            try:
                self._request("session/load", {"sessionId": conversation_id, "cwd": cwd, "mcpServers": []},
                              OPEN_TIMEOUT_S)
                self._sessions[conversation_id] = {"cwd": cwd}
                return conversation_id
            except AcpError as exc:
                if exc.code != NOT_FOUND:            # slow or broken: the chat's memory isn't given up for that
                    raise
                logger.warning("Helios doesn't have conversation %s any more (%s): the chat starts a new one",
                               conversation_id, exc)
        sid = str(self._request("session/new", {"cwd": cwd, "mcpServers": []}, OPEN_TIMEOUT_S).get("sessionId") or "")
        if not sid:
            raise AcpError("Helios opened a session without an id")
        self._sessions[sid] = {"cwd": cwd}
        return sid

    def _trim(self) -> None:
        for sid in list(self._sessions)[:-SESSIONS_MAX]:
            if len(self._sessions) <= SESSIONS_MAX:
                return
            if sid not in self._turns:
                self._close(sid)

    def _close(self, sid: str) -> None:
        self._sessions.pop(sid, None)
        try:
            self._request("session/close", {"sessionId": sid}, SET_TIMEOUT_S)
        except AcpError as exc:
            logger.info("Helios session %s wasn't closed: %s", sid, exc)

    def warm(self, cwd) -> None:
        """Start the process and open (then close) one session: what the first chat would wait for is paid now."""
        self.start()
        with self._open_lock:
            sid = str(self._request("session/new", {"cwd": str(cwd), "mcpServers": []}, OPEN_TIMEOUT_S).get("sessionId") or "")
            if sid:
                self._sessions[sid] = {"cwd": str(cwd)}
                self._close(sid)

    # Turns -----------------------------------------------------------------------------------------------
    def prompt(self, sid: str, text: str) -> Turn:
        """Start a turn in a session opened with open(). Its events arrive on turn.lines."""
        turn = Turn(sid)
        turn.put({"event": "init", "conversation_id": sid})
        with self._lock:
            if not self.alive():
                raise AcpError(self._why("Helios has stopped"))
            if sid not in self._sessions:
                raise SessionGone(f"session {sid} isn't open in this Helios")
            self._next_id += 1
            rid = self._next_id
            self._prompts[rid] = turn
            self._turns[sid] = turn
        try:
            self._send({"jsonrpc": "2.0", "id": rid, "method": "session/prompt",
                        "params": {"sessionId": sid, "prompt": [{"type": "text", "text": text}]}})
        except AcpError:
            with self._lock:
                self._prompts.pop(rid, None)
                self._turns.pop(sid, None)
            raise
        return turn

    def cancel(self, sid: str) -> None:
        """Stop the turn under way in this session, and what its commands still run. The session stays."""
        try:
            self._send({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": sid}})
        except AcpError as exc:
            logger.info("Helios's turn in %s wasn't stopped: %s", sid, exc)

    # The wire --------------------------------------------------------------------------------------------
    def _send(self, message: dict) -> None:
        with self._lock:
            proc = self._proc
        if proc is None:
            raise AcpError(self._why("Helios has stopped"))
        try:
            with self._write_lock:
                proc.stdin.write(json.dumps(message) + "\n")
                proc.stdin.flush()
        except (OSError, ValueError) as exc:
            raise AcpError(self._why("Helios has stopped")) from exc

    def _request(self, method: str, params: dict, timeout: float) -> dict:
        answer: queue.Queue = queue.Queue()
        with self._lock:
            self._next_id += 1
            rid = self._next_id
            self._waiting[rid] = answer
        try:
            self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
            try:
                message = answer.get(timeout=timeout)
            except queue.Empty:
                raise AcpError(f"Helios didn't answer {method} within {timeout:g} s") from None
        finally:
            with self._lock:
                self._waiting.pop(rid, None)
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {"message": str(message["error"])}
            raise AcpError(str(error.get("message") or error), error.get("code"))
        result = message.get("result")
        return result if isinstance(result, dict) else {}

    def _watch(self, proc) -> None:
        """Its output may stay open after it ended (something it started holds it): its end is seen here too."""
        try:
            proc.wait()
        except Exception:  # noqa: BLE001 - nothing to wait for
            pass
        time.sleep(0.2)                                     # what it wrote last, and why, is read first
        self._gone(proc, "Helios stopped")

    def _read_err(self, proc, stream) -> None:
        try:
            for line in stream:
                if line.strip():
                    self.err_tail.append(line.strip())
        except (OSError, ValueError):
            pass

    def _read_out(self, proc, stream) -> None:
        try:
            for line in stream:
                try:
                    message = json.loads(line)
                except ValueError:
                    continue
                if isinstance(message, dict):
                    self._take(message)
        except (OSError, ValueError):
            pass
        finally:
            self._gone(proc, "Helios stopped")

    def _take(self, message: dict) -> None:
        method, rid = message.get("method"), message.get("id")
        if method is None and rid is not None:              # an answer
            with self._lock:
                turn = self._prompts.pop(rid, None)
                waiting = self._waiting.get(rid)
                if turn is not None and self._turns.get(turn.session_id) is turn:
                    del self._turns[turn.session_id]
            if turn is not None:
                self._finish(turn, message)
            elif waiting is not None:
                waiting.put(message)
            return
        if method is not None and rid is not None:          # Helios asks something of Vormir: answered apart,
            threading.Thread(target=self._answer_request, args=(rid, method), daemon=True).start()   # never
            return                                          # holding up what it says
        if method == "session/update":
            params = message.get("params") or {}
            with self._lock:
                turn = self._turns.get(params.get("sessionId"))
            if turn is not None:                            # else: a conversation being loaded tells its past
                self._update(turn, params.get("update") or {})

    def _answer_request(self, rid, method: str) -> None:
        # In auto mode Helios asks nothing: what it may do is decided by Vormir's own rules (desk-consent.js).
        logger.warning("Helios asked %s, which Vormir doesn't answer: refused", method)
        reply = {"jsonrpc": "2.0", "id": rid}
        if method == "session/request_permission":
            reply["result"] = {"outcome": {"outcome": "cancelled"}}
        else:
            reply["error"] = {"code": -32601, "message": f"{method} isn't offered"}
        try:
            self._send(reply)
        except AcpError:
            pass

    def _update(self, turn: Turn, update: dict) -> None:
        kind = update.get("sessionUpdate")
        sid = turn.session_id
        if kind == "agent_message_chunk":
            text = _text(update.get("content"))
            if text:
                turn.put({"event": "step_update", "step_update": {
                    "conversation_id": sid, "step_type": "agent_response", "state": "ACTIVE", "text_delta": text}})
            return
        if kind not in ("tool_call", "tool_call_update"):
            return
        call_id = str(update.get("toolCallId") or "")
        name, params = tool_of(update)
        done = update.get("status") in DONE_STATES
        turn._seen.setdefault(call_id, time.monotonic())
        # Its start is told once its inputs are known (an update may come before them): what it runs is
        # checked against Vormir's rules (app.py _agy_forbidden) before it is shown as running.
        if call_id not in turn._tools and (params or done):
            turn._tools[call_id] = turn._seen[call_id]
            turn.put({"event": "step_update", "step_update": {
                "conversation_id": sid, "step_type": "tool", "state": "ACTIVE", "tool_name": name,
                "tool_info": {"name": name, "parameters": params}}})
        began = turn._tools.get(call_id)
        if done and began is not None:
            turn._tools[call_id] = None
            turn.put({"event": "step_update", "step_update": {
                "conversation_id": sid, "step_type": "tool", "state": "DONE", "tool_name": name,
                "duration_seconds": round(time.monotonic() - began, 3),
                "tool_info": {"name": name, "parameters": params, "output": output_of(update),
                              "failed": update.get("status") == "failed"}}})

    def _finish(self, turn: Turn, message: dict) -> None:
        result = {"conversation_id": turn.session_id}
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {"message": str(message["error"])}
            result.update(status="ERROR", error=str(error.get("message") or error))
        else:
            answer = message.get("result") if isinstance(message.get("result"), dict) else {}
            stop = str(answer.get("stopReason") or "end_turn")
            result["status"] = STATUS_OF.get(stop, stop.upper())
            usage = answer.get("usage") if isinstance(answer.get("usage"), dict) else {}
            if usage.get("totalTokens"):
                result["usage"] = {"total_tokens": usage["totalTokens"]}
        turn.put({"event": "result", "result": result})
        turn.end()

    def _why(self, what: str) -> str:
        said = " ".join(list(self.err_tail)[-WHY_LINES:])
        return f"{what}: {said}" if said else what

    def _gone(self, proc, what: str) -> None:
        """The process ended (or was replaced): everything waiting on it hears why."""
        with self._lock:
            if proc is not self._proc:
                return
            self._proc, self._ready = None, False
            self._fail_all(self._why(what))

    def _fail_all(self, why: str) -> None:
        """Under the lock: no answer will come for anything sent to the process that has gone."""
        for answer in self._waiting.values():
            answer.put({"error": {"message": why}})
        turns = list(self._prompts.values())
        self._prompts.clear()
        self._turns.clear()
        self._sessions.clear()
        for turn in turns:
            self._finish(turn, {"error": {"message": why}})
