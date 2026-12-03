"""Measure the installed HAP on a disposable local simulator, with its current sample data."""
import hashlib
import json
import re
import runpy
import statistics
import sys
import time
from pathlib import Path

harness = runpy.run_path(str(Path(__file__).with_name("harmony-note-e2e.py")))
shell, nodes = harness["shell"], harness["nodes"]
bundle = harness["BUNDLE"]


def start_to_composer():
    shell("aa", "force-stop", bundle)
    for _ in range(50):
        if not shell("pidof", bundle):
            break
        time.sleep(0.1)
    else:
        raise RuntimeError("The previous process did not terminate")
    start = time.perf_counter()
    assert "start ability successfully" in shell("aa", "start", "-a", "EntryAbility", "-b", bundle)
    observations = 0
    while time.perf_counter() - start < 25:
        observations += 1
        hierarchy = nodes()
        for row in hierarchy:
            if (row.get("key") or row.get("id")) != "quick-note-text" or row.get("enabled") != "true":
                continue
            bounds = list(map(int, re.findall(r"-?\d+", row["bounds"])))
            if len(bounds) == 4 and bounds[2] > bounds[0] and bounds[3] > bounds[1]:
                return {"elapsedMs": round((time.perf_counter() - start) * 1000, 1), "layoutReads": observations}
        time.sleep(0.08)
    raise RuntimeError("No enabled composer field appeared")


def main():
    assert shell("param", "get", "const.product.model").strip() == "emulator"
    artifact = Path(sys.argv[1]).resolve()
    assert artifact.is_file()
    samples = [start_to_composer() for _ in range(3)]
    pid = shell("pidof", bundle).strip()
    assert pid.isdecimal()
    time.sleep(60)
    memory = []
    for i in range(3):
        assert shell("pidof", bundle).strip() == pid
        text = shell("hidumper", "--mem", pid)
        match = re.search(r"^\s*Total\s+(\d+)\s", text, re.MULTILINE)
        if not match:
            raise RuntimeError("Could not read process PSS from hidumper")
        memory.append(int(match[1]))
        if i < 2:
            time.sleep(1)
    print(json.dumps({
        "device": shell("param", "get", "ohos.qemu.hvd.name").strip(),
        "api": shell("param", "get", "const.ohos.apiversion").strip(),
        "artifact": artifact.name,
        "artifactBytes": artifact.stat().st_size,
        "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
        "scope": "Three process-cold launches on an already running simulator with warmed system caches. Host wall time from issuing aa start to observing the enabled quick-note input with nonempty bounds in the ArkUI hierarchy. Includes hdc, uiTest and polling latency. Single application process PSS after 60 s on the home page, three samples 1 s apart.",
        "starts": samples,
        "startMedianMs": statistics.median(s["elapsedMs"] for s in samples),
        "idlePssKiB": memory,
        "idlePssMedianMiB": round(statistics.median(memory) / 1024, 2)
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    finally:
        shell("rm", "-f", harness["DUMP"])
