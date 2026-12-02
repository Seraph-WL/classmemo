// Run against an isolated, offline emulator with the release APK already installed.
// ADB=/path/to/adb node apps/mobile/tests/android-release-smoke.mjs emulator-5554
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const serial = process.argv[2];
assert.match(serial || "", /^emulator-\d+$/, "Pass a disposable Android emulator serial");
const packageName = "site.classmemo.mobile";
const adb = (...args) => execFileSync(process.env.ADB || "adb", ["-s", serial, ...args], {
  encoding: "utf8", timeout: 20_000, maxBuffer: 8 * 1024 * 1024,
});
const flags = adb("shell", "dumpsys", "package", packageName).match(/pkgFlags=\[([^\]]*)\]/)?.[1];
assert.ok(flags && !flags.includes("DEBUGGABLE"), "Install the separately built release variant");
const xmlFile = "/data/local/tmp/classmemo-release-smoke.xml";
try {
  adb("shell", "am", "start", "-S", "-W", "-n", packageName + "/.MainActivity");
  const deadline = Date.now() + 45_000;
  while (true) {
    adb("shell", "rm", "-f", xmlFile);
    const result = adb("shell", "uiautomator", "dump", "--compressed", xmlFile);
    const view = result.includes("dumped to") ? adb("exec-out", "cat", xmlFile) : "";
    if (view.includes("今日工作台") && view.includes("随手记正文")) break;
    if (!adb("shell", "ps", "-A").split("\n").some(line => line.trimEnd().endsWith(" " + packageName))) {
      throw new Error("The release process exited during startup. Check adb logcat -b crash.");
    }
    if (Date.now() >= deadline) {
      throw new Error("The release build did not open the teacher workbench. Check adb logcat -b crash.");
    }
    await delay(500);
  }
  console.log("The release APK cold-started and displayed the teacher workbench.");
} finally {
  adb("shell", "rm", "-f", xmlFile);
}
