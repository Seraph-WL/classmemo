"""Test a packaged ClassMemo on a running HarmonyOS emulator via the real ArkUI controls."""
import json
import os
import re
import subprocess
import time
import uuid

HDC = os.environ.get("HDC", "/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc")
TARGET = os.environ.get("HARMONY_EMULATOR", "127.0.0.1:5555")
BUNDLE = "site.classmemo.mobile"
RUN = uuid.uuid4().hex[:10]
DUMP = "/data/local/tmp/classmemo-notes-" + RUN + ".json"


def shell(*args):
    reply = subprocess.run([HDC, "-t", TARGET, "shell", *map(str, args)], capture_output=True, text=True,
                           check=True, timeout=15)
    return reply.stdout.strip()


def ui(*args):
    return shell("uitest", "uiInput", *args)


def nodes():
    shell("uitest", "dumpLayout", "-b", BUNDLE, "-p", DUMP)
    raw = shell("cat", DUMP)
    try:
        stack = [json.loads(raw)]
    except ValueError:
        return []
    found = []
    while stack:
        current = stack.pop()
        found.append(current.get("attributes", {}))
        stack.extend(current.get("children", []))
    return found


def wait(predicate, description):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        for item in nodes():
            if predicate(item):
                return item
        time.sleep(.15)
    raise AssertionError("Timed out waiting for " + description)


def identified(name):
    return wait(lambda a: a.get("id") == name or a.get("key") == name, name)


def has_text(value):
    return wait(lambda a: any(value in a.get(k, "") for k in ("text", "originalText", "description")), value)


def tap(item):
    x1, y1, x2, y2 = [int(n) for n in re.findall(r"-?\d+", item["bounds"])]
    assert x2 > x1 and y2 > y1, item["bounds"]
    ui("click", (x1+x2)//2, (y1+y2)//2)


def restart():
    shell("aa", "force-stop", BUNDLE)
    shell("aa", "start", "-a", "EntryAbility", "-b", BUNDLE)


def main():
    # Limit probes to the emulator designated by the caller.
    if not TARGET.startswith("127.0.0.1:"):
        raise RuntimeError("Select the local emulator for this fixture")
    title = "ClassMemoTest" + RUN
    updated = title + "Review"
    restart()
    field = identified("quick-note-text")
    previous = field.get("text", "")
    if previous not in ("", "记下刚才发生的事…") and not re.fullmatch(r"ClassMemoTest[0-9a-f]{1,10}", previous):
        raise RuntimeError("The test emulator has an existing draft; use a clean test profile.")
    tap(field)
    if previous.startswith("ClassMemoTest"):
        ui("keyEvent", 2072, 2017)
    ui("text", title)
    has_text("草稿已存本机")
    restart()
    assert identified("quick-note-text").get("text") == title
    tap(identified("quick-note-save"))
    has_text("待发送")
    tap(identified("nav-1"))
    tap(identified("record-search"))
    ui("text", RUN)
    row = wait(lambda a: (a.get("key") or a.get("id", "")).startswith("record-") and (a.get("key") or a.get("id")) != "record-search", "filtered record")
    tap(row)
    field = identified("observation-body")
    assert field.get("text") == title
    tap(field)
    # Select all through the platform IME. Both key codes are SDK KEYCODE_CTRL_LEFT and KEYCODE_A.
    ui("keyEvent", 2072, 2017)
    ui("text", updated)
    assert identified("observation-body").get("text") == updated
    tap(identified("observation-save"))
    restart()
    has_text(updated)
    assert not identified("quick-note-text").get("text") or identified("quick-note-text").get("text") == "记下刚才发生的事…"
    tap(identified("nav-2"))
    has_text("WebDAV")
    print(json.dumps({"offlineDraftSurvivedRestart": True, "savedToLocalList": True, "searchAndEdit": True,
                      "editSurvivedRestart": True, "syncSettingsReachable": True, "record": updated}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    finally:
        shell("rm", "-f", DUMP)
