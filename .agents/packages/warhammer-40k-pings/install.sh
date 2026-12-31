#!/bin/sh
# ---metadata---
# @file install.sh
# @description Registers Warhammer 40k Pings globally in every agent host found (Claude Code, Codex, Cursor). Each host calls the rheingold hook entry `hook.ts pings <host>`, which plays ping.sh. A file is written only when its settings change, <config>.w40k-backup is the state before that. Fetches the default pack when none is active.
# @depends ../../mcp/rheingold/src/hook.ts, fetch-pack.sh, python3
# Usage: ./install.sh              add (or refresh) the hooks in every host found
#        ./install.sh --uninstall  remove only ours
# Exit code 1: a host was skipped, its file cannot be read or written.
set -e
: "${HOME:?}"
dir=$(cd "$(dirname "$0")" && pwd)
hook=$(cd "$dir/../../mcp/rheingold/src" && pwd)/hook.ts
# RHEINGOLD_NODE (e.g. a stable symlink, so a node upgrade keeps hooks working), else the node on PATH.
node="${RHEINGOLD_NODE:-$(command -v node)}"
chmod +x "$dir/ping.sh" "$dir/fetch-pack.sh"
if [ "${1:-}" != "--uninstall" ] && [ ! -f "${RHEINGOLD_PINGS_HOME:-$HOME/.rheingold/pings}/pack" ]; then
  "$dir/fetch-pack.sh"
fi

# A host whose file cannot be read is left alone and named; the others go on and the exit code tells.
failed=0
python3 - "$node" "$hook" "${1:-}" <<'PY' || failed=1
import json, os, re, sys, tempfile
node, hook, mode = sys.argv[1:4]
home, install = os.environ["HOME"], mode != "--uninstall"

# Ours is the whole command as written here, with any node and hook path, or the old direct ping.sh call.
# A command that only mentions them, or runs them together with something else, is the user's.
OURS = re.compile(r'"[^"]+" --experimental-strip-types "[^"]*/hook\.ts" pings \w+'
                  r'|(?:(?:/bin/)?(?:ba|z)?sh )?(?:(["\'])(?:(?!\1).)*/warhammer-40k-pings/ping\.sh\1|[^\s";&|]*/warhammer-40k-pings/ping\.sh)(?: [\w.]+)?')
HOSTS = [  # host, its folder, its file, a new file, events with their matcher
    ("claude", ".claude", "settings.json", {}, {"SessionStart": None, "UserPromptSubmit": None, "Stop": None,
     "Notification": "permission_prompt", "PreCompact": None, "SessionEnd": None}),
    ("codex", ".codex", "hooks.json", {}, {"SessionStart": None, "UserPromptSubmit": None, "Stop": None,
     "PermissionRequest": None, "PreCompact": None, "SessionEnd": None}),
    ("cursor", ".cursor", "hooks.json", {"version": 1, "hooks": {}}, dict.fromkeys(
     ["sessionStart", "beforeSubmitPrompt", "stop", "preCompact", "sessionEnd"])),
]

def ours(entry):
    return isinstance(entry.get("command"), str) and OURS.fullmatch(entry["command"].strip())

def update(items, fresh, flat):
    """The entries of one event: the first of ours gets the command `fresh`, any other of ours goes, all else stays in place."""
    kept = False
    def sift(entries):
        nonlocal kept
        rest = []
        for entry in entries:
            if not ours(entry):
                rest.append(entry)
            elif fresh and not kept:
                kept = True
                rest.append({**entry, "command": fresh})
        return rest
    if flat:
        return sift(items), kept
    groups = []
    for group in items:
        rest = sift(group["hooks"])
        if rest or not group["hooks"]:
            groups.append({**group, "hooks": rest})
    return groups, kept

def settings(host, doc, events):
    """The settings as they should be. Raises ValueError when they have another form than a hook file."""
    flat, command = host == "cursor", f'"{node}" --experimental-strip-types "{hook}" pings {host}'
    hooks = doc.get("hooks", {}) if isinstance(doc, dict) else None
    listed = lambda items: isinstance(items, list) and all(isinstance(item, dict) for item in items)
    if not isinstance(hooks, dict) or not all(listed(items) and (flat or all(listed(group.get("hooks")) for group in items)) for items in hooks.values()):
        raise ValueError("not the form of a hook file")
    done, missing = {}, dict(events) if install else {}
    for event, items in hooks.items():
        rest, kept = update(items, command if event in missing else None, flat)
        if kept:
            del missing[event]
        if rest or not items:
            done[event] = rest
    for event, matcher in missing.items():
        own = {"command": command} if flat else {"hooks": [{"type": "command", "command": command, "timeout": 3}]}
        done.setdefault(event, []).append({"matcher": matcher, **own} if matcher else own)
    result = {**doc, "hooks": done}
    if not done and hooks and not flat:
        del result["hooks"]
    return result if done or "hooks" in doc else doc

def put(files, access):
    """Writes every file beside its place first and renames them last, so none is half written; a link stays a link."""
    parts = []
    try:
        for path, data in files:
            path = os.path.realpath(path)
            handle, part = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".w40k-")
            parts.append((part, path))
            with os.fdopen(handle, "wb") as out:
                out.write(data)
                out.flush()
                os.fsync(out.fileno())
            os.chmod(part, access)
        for part, path in parts:
            os.replace(part, path)
    finally:
        for part, _ in parts:
            if os.path.exists(part):
                os.unlink(part)

# Every file is read and worked out before the first one is written.
work, failed = [], False
for host, folder, name, new, events in HOSTS:
    path = f"{home}/{folder}/{name}"
    if not os.path.isdir(f"{home}/{folder}"):
        continue
    try:
        old = open(path, "rb").read() if os.path.exists(path) else None
        doc = new if old is None else json.loads(old.decode("utf-8"))
        after = settings(host, doc, events)
        data = (json.dumps(after, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
        work.append((host, path, old, data, after == doc))
    except (OSError, ValueError) as error:
        failed = True
        print(f"{host}: SKIPPED, {path} cannot be read ({error}); nothing changed there", file=sys.stderr)
for host, path, old, data, same in work:
    if same:
        print(f"{host}: {'up to date' if install else 'nothing to remove'} ({path})")
        continue
    try:
        access = 0o644 if old is None else os.stat(path).st_mode & 0o777
        put([(path + ".w40k-backup", old)][:old is not None] + [(path, data)], access)
        print(f"{host}: {'installed' if install else 'removed'} ({path})")
    except OSError as error:
        failed = True
        print(f"{host}: SKIPPED, {path} cannot be written ({error})", file=sys.stderr)
sys.exit(failed)
PY

exit "$failed"
