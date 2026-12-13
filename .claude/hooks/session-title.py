#!/usr/bin/env python3
"""Session title convention, enforced by hooks.

Every chat is tied to a Notion roadmap task and titled
    "<emoji> <3 to 5 English keywords> (UBU-<n>)"   e.g. "🎙️ Recording import (UBU-1)"
The emoji carries the state:
    ✅  the PR is merged AND its changes are live
    ⚠️  blocked, or waiting on the user (a decision, an approval, an access)
    any other emoji: illustrates what the task is working on

Usage (see .claude/settings.json):
    session-title.py prompt   UserPromptSubmit: injects the convention and the current title
    session-title.py stop     Stop: sends Claude back once when the title is missing or stale

The current title is read from this session's own transcript (the last call to
the set_session_title tool). Cloud sessions only: locally there is no tool to
rename a chat, so the script exits silently. Never blocks twice in a row
(stop_hook_active), and never fails the session (all errors swallowed).
"""
import json
import os
import re
import sys

TITLE_RE = re.compile(r"^(\S+)\s+\S.*\(([A-Z][A-Z0-9]+-\d+)\)\s*$")
DONE = "✅"
BLOCKED = "⚠"  # matches ⚠️ with or without the variation selector

CONVENTION = (
    "Working conventions (project rule, see CLAUDE.md): every task or "
    "investigation the user gives gets a ticket in Notion Ubuntu > Roadmap (search the "
    "Roadmap database first, create one if none matches), and this chat is renamed with "
    "mcp__claude-code-remote__set_session_title to "
    "\"<emoji> <3-5 English keywords> (UBU-<n>)\", e.g. \"🎙️ Recording import (UBU-1)\". "
    "Emoji: ✅ only once the PR is merged AND the change is live; ⚠️ while blocked "
    "or waiting on the user; otherwise an emoji that illustrates the work. "
    "When the user answers a ⚠️ question and work resumes, switch back to the topic emoji. "
    "A new, unrelated task from the user gets its own Notion task and a new title. "
    "Tickets are written in English with the template in CLAUDE.md "
    "(title \"[Area] Outcome\"; body Context, Goal, Scope, Acceptance criteria, Links)."
)


def read_transcript(path):
    """Return (last_title, events) where events is an ordered list of
    ('title', str) / ('merge', None) / ('text', str) from assistant turns."""
    events = []
    last_title = None
    if not path or not os.path.exists(path):
        return None, events
    with open(path, encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                entry = json.loads(line)
            except ValueError:
                continue
            if entry.get("type") != "assistant":
                continue
            content = (entry.get("message") or {}).get("content") or []
            if not isinstance(content, list):
                continue
            for block in content:
                if not isinstance(block, dict):
                    continue
                kind = block.get("type")
                if kind == "text" and block.get("text"):
                    events.append(("text", block["text"]))
                elif kind == "tool_use":
                    name = block.get("name") or ""
                    data = block.get("input") or {}
                    if name.endswith("set_session_title") and isinstance(data.get("title"), str):
                        last_title = data["title"].strip()
                        events.append(("title", last_title))
                    elif "merge_pull_request" in name:
                        events.append(("merge", None))
                    elif name == "Bash":
                        cmd = str(data.get("command") or "")
                        if re.search(r"pulls/\d+/merge\b", cmd) and "PUT" in cmd.upper():
                            events.append(("merge", None))
    return last_title, events


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))


def on_prompt(payload):
    title, _ = read_transcript(payload.get("transcript_path"))
    current = f"Current title: \"{title}\"." if title else "This chat has no title yet: set one this turn."
    emit({
        "hookSpecificOutput": {
            "hookEventName": "UserPromptSubmit",
            "additionalContext": f"{CONVENTION} {current}",
        }
    })


def on_stop(payload):
    if payload.get("stop_hook_active"):
        return
    title, events = read_transcript(payload.get("transcript_path"))

    if not title or not TITLE_RE.match(title):
        found = f"The current title \"{title}\" does not match." if title else "This chat has no title yet."
        emit({"decision": "block", "reason": (
            f"{found} {CONVENTION} Create or find the Notion task, set the title, then end the turn."
        )})
        return

    emoji = TITLE_RE.match(title).group(1)
    last_title_idx = max(i for i, (k, _) in enumerate(events) if k == "title")
    merged_since = any(k == "merge" for k, _ in events[last_title_idx + 1:])
    if merged_since and not emoji.startswith(DONE):
        emit({"decision": "block", "reason": (
            "A pull request was merged since the title was last set. If its changes are "
            f"live, retitle with ✅ (keep the keywords and the task id: \"{title}\"). If the "
            "deploy is still running, keep the current emoji and end the turn."
        )})
        return

    texts = [v for k, v in events if k == "text"]
    last_text = texts[-1].strip() if texts else ""
    asks_user = last_text.rstrip().endswith("?") or bool(
        re.search(r"\?\s*$", last_text[-600:], re.M)
    )
    if asks_user and not emoji.startswith(BLOCKED) and not emoji.startswith(DONE):
        emit({"decision": "block", "reason": (
            "Your last message ends on a question to the user. If the work now waits on "
            f"their answer, retitle with ⚠️ (\"{title}\" with ⚠️ as the emoji); if it does "
            "not, leave the title. Then end the turn without repeating your message."
        )})


def main():
    if os.environ.get("CLAUDE_CODE_REMOTE") != "true":
        return
    try:
        payload = json.load(sys.stdin)
    except ValueError:
        payload = {}
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    if mode == "prompt":
        on_prompt(payload)
    elif mode == "stop":
        on_stop(payload)


if __name__ == "__main__":
    try:
        main()
    except Exception:  # never break the session over a title
        pass
