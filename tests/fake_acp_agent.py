"""A stand-in for `agy acp` in tests: the same JSON-RPC on stdin/stdout, no model, nothing leaves the machine.

What it does in a turn is read from the user's words (the last line of the prompt):
  slow    starts a command and waits until the turn is cancelled
  stuck   starts a command and ignores being cancelled
  orphan  exits, while something it started keeps its output open
  tool    runs a command (echo hi), then answers
  says first  writes a few words before anything else (with tool: words, then the command)
  picture X  looks at attachments/X with view_file (X may be a path), then answers
  mcp     calls Vormir's desktop_read tool through call_mcp_tool, then answers
  byhand  starts a command that presses keys by itself, then waits (it should be killed)
  die     says why on stderr and exits
  ask     asks for permission first, and says what it was told
  fail    the prompt fails with an error
  wait    answers after 1.5 s
  else    answers "Answer: <the words>"
Everything asked of it is written, one JSON line each, to the file in FAKE_ACP_LOG.
"""
import json
import os
import sys
import threading
import time

LOG = os.environ.get("FAKE_ACP_LOG", "")
out_lock = threading.Lock()
cancels: dict[str, threading.Event] = {}
answers: dict[int, dict] = {}
asked = threading.Condition()
sessions = 0


def log(**row):
    if LOG:
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(row) + "\n")


def send(obj):
    with out_lock:
        sys.stdout.write(json.dumps(obj) + "\n")
        sys.stdout.flush()


def update(sid, **u):
    send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": u}})


def done(rid, stop="end_turn"):
    send({"jsonrpc": "2.0", "id": rid, "result": {"stopReason": stop, "usage": {"totalTokens": 42}}})


def say(sid, text):
    for part in (text[: len(text) // 2], text[len(text) // 2:]):
        update(sid, sessionUpdate="agent_message_chunk", content={"type": "text", "text": part})


def tool(sid, call_id, name, raw, status, output=None):
    if status == "in_progress":         # as ACP agents may: first the call, its inputs in an update after it
        update(sid, sessionUpdate="tool_call", toolCallId=call_id, name=name, rawInput={}, status="pending", title=name)
    u = {"sessionUpdate": "tool_call_update", "toolCallId": call_id,
         "name": name, "args": raw, "rawInput": raw, "status": status, "kind": "execute", "title": name}
    if output is not None:
        u["rawOutput"] = {"output": output}
    update(sid, **u)


def turn(rid, sid, words):
    stop = cancels.setdefault(sid, threading.Event())
    stop.clear()
    if "die" in words:
        sys.stderr.write("agy: signed out, please sign in again\n")
        sys.stderr.flush()
        os._exit(3)
    if "orphan" in words:
        import subprocess
        subprocess.Popen([sys.executable, "-c", "import time; time.sleep(8)"], stdout=sys.stdout, stderr=sys.stderr)
        sys.stderr.write("agy: crashed\n")
        sys.stderr.flush()
        os._exit(4)
    if "stuck" in words:
        tool(sid, "c1", "run_command", {"CommandLine": "Start-Sleep 30"}, "in_progress")
        time.sleep(30)
        done(rid)
        return
    if "fail" in words:
        send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32000, "message": "quota reached"}})
        return
    if "slow" in words or "byhand" in words:
        command = "powershell -c [System.Windows.Forms.SendKeys]::SendWait('x')" if "byhand" in words else "Start-Sleep 30"
        tool(sid, "c1", "run_command", {"CommandLine": command}, "in_progress")
        stop.wait(30)
        log(op="cancelled" if stop.is_set() else "slept", sid=sid)
        done(rid, "cancelled" if stop.is_set() else "end_turn")
        return
    if "says first" in words:
        say(sid, "one sec, checking ")
    if "tool" in words:
        tool(sid, "c1", "run_command", {"CommandLine": "echo hi"}, "in_progress")
        tool(sid, "c1", "run_command", {"CommandLine": "echo hi"}, "completed", "hi")
    if words.startswith("picture "):
        raw = {"AbsolutePath": words.split(" ", 1)[1] if ":" in words or words.split(" ", 1)[1].startswith("/") else f"attachments/{words.split(' ', 1)[1]}"}
        tool(sid, "c3", "view_file", raw, "in_progress")
        tool(sid, "c3", "view_file", raw, "completed", "an image")
    if "mcp" in words:
        raw = {"ServerName": "vormir", "ToolName": "desktop_read", "Arguments": json.dumps({"window": "Paint"})}
        tool(sid, "c2", "call_mcp_tool", raw, "in_progress")
        tool(sid, "c2", "call_mcp_tool", raw, "failed", "no such window")
    if "ask" in words:
        send({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission",
              "params": {"sessionId": sid, "options": [{"optionId": "allow", "kind": "allow_once"}]}})
        with asked:
            asked.wait_for(lambda: 900 in answers, 10)
        log(op="permission", answer=answers.get(900))
    if "wait" in words:
        time.sleep(1.5)
    say(sid, f"Answer: {words}")
    done(rid)


def main():
    global sessions
    log(op="start", pid=os.getpid())
    for line in sys.stdin:
        msg = json.loads(line)
        method, rid, p = msg.get("method"), msg.get("id"), msg.get("params") or {}
        if method is None:                       # an answer to what we asked
            with asked:
                answers[rid] = msg
                asked.notify_all()
            continue
        if method == "initialize":
            send({"jsonrpc": "2.0", "id": rid, "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": True}}})
        elif method == "session/new":
            if not os.path.isdir(p.get("cwd", "")):
                send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32602, "message": "no such folder"}})
                continue
            sessions += 1
            sid = f"00000000-0000-0000-0000-{sessions:012d}"
            log(op="new", sid=sid, cwd=p["cwd"])
            send({"jsonrpc": "2.0", "id": rid, "result": {"sessionId": sid}})
        elif method == "session/load":
            sid = p.get("sessionId", "")
            if sid.startswith("gone"):
                send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32002, "message": f"Session not found: {sid}"}})
                continue
            if sid.startswith("broken"):
                send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32603, "message": "internal error"}})
                continue
            log(op="load", sid=sid, cwd=p.get("cwd"))
            update(sid, sessionUpdate="user_message_chunk", content={"type": "text", "text": "an old question"})
            update(sid, sessionUpdate="agent_message_chunk", content={"type": "text", "text": "an old answer"})
            send({"jsonrpc": "2.0", "id": rid, "result": {}})
        elif method in ("session/set_mode", "session/set_model", "session/close"):
            log(op=method.split("/")[1], sid=p.get("sessionId"), value=p.get("modeId") or p.get("modelId"))
            send({"jsonrpc": "2.0", "id": rid, "result": {}})
        elif method == "session/prompt":
            words = p["prompt"][0]["text"].rsplit("\n", 1)[-1]
            log(op="prompt", sid=p["sessionId"], words=words)
            threading.Thread(target=turn, args=(rid, p["sessionId"], words), daemon=True).start()
        elif method == "session/cancel":
            log(op="cancel", sid=p.get("sessionId"))
            cancels.setdefault(p.get("sessionId"), threading.Event()).set()
        elif rid is not None:
            send({"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": "unknown"}})


if __name__ == "__main__":
    main()
