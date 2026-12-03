"""Verify first-time desktop connection import on a clean local HarmonyOS emulator."""
import json
from pathlib import Path
import runpy
import shlex
import time

device = runpy.run_path(str(Path(__file__).with_name("harmony-note-e2e.py")))
shell, ui = device["shell"], device["ui"]
tap, field, wait = device["tap"], device["identified"], device["wait"]
bundle = device["BUNDLE"]
db = "/data/app/el2/100/database/" + bundle + "/entry/rdb/teacher-notebook.db"
endpoint = "https://school.example/dav"
directory = "教研组/四年级"


def sql(query):
    return shell("sqlite3 -readonly " + db + " " + shlex.quote(query))


def enter(control, text):
    current = field(control)
    tap(current)
    if current.get("text"):
        ui("keyEvent", 2072, 2017)  # Ctrl+A
        ui("keyEvent", 2055)  # Delete the selection before injecting IME text.
        expect_field(control, "")
    shell("uitest uiInput text " + shlex.quote(text))
    ui("keyEvent", "Back")


def paste_from_prefix(text):
    # Use the emulator clipboard via the normal system Copy and Paste commands.
    enter("dav-prefix", text)
    # The simulator IME can insert a matching closing brace while typing ASCII JSON.
    if field("dav-prefix")["text"] == text + "}":
        tap(field("dav-prefix"))
        ui("keyEvent", 2082)  # End
        ui("keyEvent", 2055)
        ui("keyEvent", "Back")
    expect_field("dav-prefix", text)
    tap(field("dav-prefix"))
    ui("keyEvent", 2072, 2017)
    ui("keyEvent", 2072, 2019)  # Ctrl+C
    ui("keyEvent", "Back")
    tap(field("dav-endpoint"))
    ui("keyEvent", 2072, 2038)  # Ctrl+V
    ui("keyEvent", "Back")


def expect_field(key, value):
    return wait(lambda a: a.get("key") == key and a.get("text") == value, key)


def handoff(prefix):
    return "ClassMemo-WebDAV/1 " + json.dumps({"endpoint": endpoint + "/", "prefix": prefix},
                                             ensure_ascii=False, separators=(",", ":"))


def settings():
    device["restart"]()
    time.sleep(1)
    tap(field("nav-2"))


def check():
    assert device["TARGET"].startswith("127.0.0.1:") and shell("param get const.product.model") == "emulator"
    settings()
    assert sql("SELECT count(*) FROM notes") == "0"
    assert sql("SELECT count(*) FROM meta WHERE key <> 'device'") == "0", "Use a fresh simulator profile"
    expect_field("dav-endpoint", "")
    text = handoff("/" + directory + "/")
    try:
        enter("dav-endpoint", "https://old.example")
        enter("dav-username", "fixture-user")
        enter("dav-password", "fixture-password")
        enter("dav-passphrase", "fixture-key")
        paste_from_prefix('ClassMemo-WebDAV/1 {"endpoint":"https://bad.example","prefix":"","password":"fixture"}')
        device["has_text"]("重新复制")
        expect_field("dav-endpoint", "https://old.example")
        assert field("dav-save")["enabled"] == "false"
        paste_from_prefix(text)
        expect_field("dav-endpoint", endpoint)
        expect_field("dav-prefix", directory)
        device["has_text"]("已填入地址和目录")
        for key in ["dav-username", "dav-password", "dav-passphrase"]:
            expect_field(key, "")
        paste_from_prefix(handoff(""))
        expect_field("dav-endpoint", endpoint)
        assert expect_field("dav-prefix", "")["hint"] == "留空使用远端地址的根目录"
        assert sql("SELECT count(*) FROM meta WHERE key='dav'") == "0"
        settings()
        expect_field("dav-endpoint", "")
        expect_field("dav-prefix", "classmemo")
        paste_from_prefix(text)
        ui("dircFling", 2)
        tap(field("dav-save"))
        field("dav-send")
        settings()
        tap(device["has_text"]("编辑连接设置"))
        expect_field("dav-endpoint", endpoint)
        expect_field("dav-prefix", directory)
        saved = json.loads(sql("SELECT value FROM meta WHERE key='dav'"))
        assert saved == {"endpoint": endpoint, "prefix": directory, "username": "", "secret": ""}
        assert all("粘贴" not in item.get("text", "") for item in device["nodes"]())
        print(json.dumps({"nativePaste": True, "invalidRejected": True, "credentialsCleared": True,
                          "emptyRootAndPlaceholder": True, "manualSaveRequired": True, "persistedAfterRestart": True,
                          "savedConnectionUsesManualEditor": True}, ensure_ascii=False))
    finally:
        # Remove only our two settings rows when they still belong to this fixture.
        shell("aa", "force-stop", bundle)
        stored = sql("SELECT value FROM meta WHERE key='dav'")
        if stored and json.loads(stored).get("endpoint") == endpoint:
            shell("sqlite3 " + db + " " + shlex.quote("DELETE FROM meta WHERE key IN ('dav','space')"))
        settings()
        expect_field("dav-endpoint", "")
        assert sql("SELECT count(*) FROM meta WHERE key <> 'device'") == "0"
        device["restart"]()
        time.sleep(1)
        expect_field("quick-note-text", "")
        device["has_text"]("记下的文字、照片和录音会出现在这里")
        shell("rm", "-f", device["DUMP"])


if __name__ == "__main__":
    check()
