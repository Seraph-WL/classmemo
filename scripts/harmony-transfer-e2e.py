"""Use a local emulator with one recorded audio clip and one imported test image.

Send its notes to the packaged desktop and check the imported bytes against the
original files on this emulator. Use synthetic records in a dedicated profile.
"""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]
device = runpy.run_path(str(ROOT / "scripts/harmony-note-e2e.py"))
hdc, target = device["HDC"], device["TARGET"]
shell, ui, tap = device["shell"], device["ui"], device["tap"]
identify, wait, nodes = device["identified"], device["wait"], device["nodes"]
run = uuid.uuid4().hex[:8]
port = int(os.environ.get("CLASSMEMO_HARMONY_TEST_PORT", "43859"))
marker = "HarmonyTransfer" + run
recorded_note = "HarmonyVoice" + run
secret = "ClassMemoFixture"
objects = {}
prefix = "harmony-" + run
lost_ack = False


class DAV(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, code, body=b"", content="application/json"):
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Type", content)
        self.end_headers()
        self.wfile.write(body)

    def do_MKCOL(self):
        self.reply(201)

    def do_GET(self):
        if self.path in objects:
            self.reply(200, objects[self.path])
        else:
            self.reply(404)

    def do_PUT(self):
        global lost_ack
        # Native RCP can stream UploadFromFile using chunked transfer encoding.
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            body = bytearray()
            while True:
                length = int(self.rfile.readline().split(b";", 1)[0].strip(), 16)
                if length == 0:
                    while self.rfile.readline().strip():
                        pass
                    break
                body.extend(self.rfile.read(length))
                assert self.rfile.read(2) == b"\r\n"
            body = bytes(body)
        else:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            assert json.loads(body)["encryption"] == "aes-256-gcm"
        except (ValueError, KeyError, AssertionError):
            print("Invalid envelope", self.path.split("/")[-2], len(body), self.headers.get("Transfer-Encoding"),
                  self.headers.get("Content-Length"), flush=True)
            self.reply(422)
            return
        if self.path in objects:
            self.reply(412)
        else:
            objects[self.path] = body
            if "/changes/" in self.path and not lost_ack:
                lost_ack = True
                self.reply(503)
            else:
                self.reply(201)

    def do_PROPFIND(self):
        prefix = self.path.rstrip("/") + "/"
        children = [k for k in objects if k.startswith(prefix) and "/" not in k[len(prefix):]]
        items = "".join("<d:response><d:href>" + k + "</d:href></d:response>" for k in children)
        self.reply(207, ('<d:multistatus xmlns:d="DAV:">' + items + "</d:multistatus>").encode(), "application/xml")


def enter(control, value):
    item = identify(control)
    tap(item)
    ui("keyEvent", 2072, 2017)
    ui("text", value)
    ui("keyEvent", "Back")


def find_field(control):
    for _ in range(4):
        for a in nodes():
            if a.get("key") == control or a.get("id") == control:
                return a
        b = identify("nav-2")["bounds"]
        _, bottom, _, _ = map(int, re.findall(r"-?\d+", b))
        ui("swipe", 450, bottom - 80, 450, min(380, bottom // 3), 700)
    return identify(control)


def test():
    if not target.startswith("127.0.0.1:"):
        raise RuntimeError("Select a disposable local emulator for this test")
    endpoint = "http://127.0.0.1:" + str(port)
    worker_path = Path(os.environ.get("CLASSMEMO_TEST_WORKER", ROOT / "release/mac-arm64/classmemo.app/Contents/Resources/bin/classmemo-worker"))
    dav = ThreadingHTTPServer(("127.0.0.1", port), DAV)
    threading.Thread(target=dav.serve_forever, daemon=True).start()
    hdc_args = [hdc, "-t", target]
    forward = ["tcp:" + str(port), "tcp:" + str(port)]
    forwarding = False
    try:
        with tempfile.TemporaryDirectory(prefix="classmemo-harmony-desktop-") as folder:
            worker = subprocess.Popen([str(worker_path), "--data-dir", folder], text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            try:
                def rpc(method, params=None):
                    request_id = uuid.uuid4().hex
                    worker.stdin.write(json.dumps({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}) + "\n")
                    worker.stdin.flush()
                    for line in worker.stdout:
                        reply = json.loads(line)
                        if reply.get("id") == request_id:
                            if "error" in reply:
                                raise RuntimeError(reply["error"]["message"])
                            return reply["result"]
                    raise RuntimeError("Desktop worker exited")

                config = {"enabled": True, "backend": "webdav", "endpoint": endpoint, "prefix": prefix,
                          "passphrase": secret, "syncAttachments": True}
                rpc("sync.configure", {"config": config})
                initial = rpc("sync.run")
                assert initial["status"] == "idle", initial
                started = subprocess.check_output(hdc_args + ["rport", *forward], text=True)
                assert "success" in started.lower() or "result:ok" in started.lower(), started
                forwarding = True
                device["restart"]()
                tap(identify("nav-2"))
                if any((a.get("key") or a.get("id")) == "dav-send" for a in nodes()):
                    tap(device["has_text"]("编辑连接设置"))
                existing = identify("dav-endpoint").get("text", "")
                if existing.startswith("http") and existing != endpoint and "://" in existing and existing not in ("https://…", "https://..."):
                    raise RuntimeError("Existing sync target. Use a dedicated test emulator.")
                tap(identify("nav-0"))
                draft = identify("quick-note-text")
                if draft.get("text", "") not in ("", "记下刚才发生的事…"):
                    raise RuntimeError("Existing draft on emulator; using it would overwrite work.")
                tap(draft)
                ui("text", marker)
                device["has_text"]("草稿已存本机")
                device["restart"]()
                assert identify("quick-note-text").get("text") == marker
                tap(identify("quick-note-save"))
                wait(lambda a: marker in a.get("text", ""), "saved observation")
                tap(identify("quick-note-text"))
                ui("text", recorded_note)
                device["has_text"]("草稿已存本机")
                ui("keyEvent", "Back")
                tap(identify("capture-voice"))
                wait(lambda a: bool(re.search(r"结束并保存\s+\d+:(?!00)\d\d", a.get("text", ""))), "running recorder")
                tap(identify("capture-voice"))
                wait(lambda a: (a.get("key") or a.get("id", "")) == "quick-note-text" and
                     a.get("text", "") in ("", "记下刚才发生的事…"), "saved and cleared voice draft")
                device["has_text"](recorded_note)
                tap(identify("nav-2"))
                if any((a.get("key") or a.get("id")) == "dav-send" for a in nodes()):
                    tap(device["has_text"]("编辑连接设置"))
                find_field("dav-endpoint")
                enter("dav-endpoint", endpoint)
                find_field("dav-prefix")
                enter("dav-prefix", prefix)
                find_field("dav-passphrase")
                enter("dav-passphrase", secret)
                tap(find_field("dav-save"))
                tap(identify("dav-send"))
                device["has_text"]("503")
                assert lost_ack
                tap(identify("dav-send"))
                device["has_text"]("没有待发送的记录")
                result = rpc("sync.run")
                assert result["status"] == "idle", result
                seen = rpc("entity.list", {"kind": "record", "limit": 500})["items"]
                assert sum(n["data"].get("text") == marker for n in seen) == 1
                assert sum(n["data"].get("text") == recorded_note and n["data"].get("source") == "recording" for n in seen) == 1
                attachments = []
                for item in seen:
                    aid = item["data"].get("attachmentId")
                    if aid:
                        meta = rpc("attachments.list", {"ids": [aid]})[0]
                        blob_file = Path(rpc("internal.attachmentPath", {"id": aid}))
                        raw = blob_file.read_bytes()
                        checksum = hashlib.sha256(raw).hexdigest()
                        assert checksum == meta["sha256"]
                        captures = os.environ.get("HARMONY_TEST_CAPTURES", "/data/app/el2/100/base/site.classmemo.mobile/haps/entry/files/captures")
                        assert shell("sha256sum", captures + "/" + checksum).split()[0] == checksum
                        attachments.append({"mime": meta["mimeType"], "size": len(raw), "sha256": meta["sha256"]})
                assert {"audio", "image"} <= {item["mime"].split("/")[0] for item in attachments}, "Import a test photo and record audio on the emulator first"
                assert rpc("sync.run")["status"] == "idle"
                assert {n["id"] for n in rpc("entity.list", {"kind": "record", "limit": 500})["items"]} == {n["id"] for n in seen}
                for encoded in objects.values():
                    envelope = json.loads(encoded)
                    assert envelope["encryption"] == "aes-256-gcm" and marker.encode() not in encoded
                    assert base64.b64decode(envelope["payload"])
                worker.terminate()
                worker.wait(timeout=8)
                executable = ROOT / "release/mac-arm64/classmemo.app/Contents/MacOS/classmemo"
                subprocess.run(["node", "scripts/fixtures/harmony-desktop-receipt.mjs", folder, marker], cwd=ROOT,
                               env={**os.environ, "CLASSMEMO_TEST_PACKAGED_EXECUTABLE": os.environ.get("CLASSMEMO_TEST_PACKAGED_EXECUTABLE", str(executable))},
                               timeout=90, check=True)
                print(json.dumps({"newNoteVisibleOnDesktop": True, "newVoiceRecordingOnDesktop": True,
                                  "desktopRecords": len(seen), "repeatSyncNoDuplicates": True,
                                  "lostAcknowledgementRetried": True, "onlyEncryptedObjects": True, "attachmentsVerified": attachments}, ensure_ascii=False))
            finally:
                worker.terminate()
                worker.wait(timeout=8)
    finally:
        dav.shutdown()
        dav.server_close()
        if forwarding:
            subprocess.run(hdc_args + ["fport", "rm", *forward], stdout=subprocess.DEVNULL)
        shell("rm", "-f", device["DUMP"])


if __name__ == "__main__":
    test()
