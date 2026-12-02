// Run a release build on an isolated emulator with a populated student roster.
// ADB=/path/to/adb node apps/mobile/tests/android-frame-audit.mjs emulator-5580
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { loadavg } from "node:os";
import { setTimeout as delay } from "node:timers/promises";

const serial = process.argv[2];
assert.match(serial || "", /^emulator-\d+$/, "Pass the isolated emulator serial.");
const packageName = "site.classmemo.mobile";
function shell(...args) {
  const port = process.env.ANDROID_ADB_SERVER_PORT || "5037";
  return execFileSync(process.env.ADB || "adb", ["-P", port, "-s", serial, "shell", ...args], {
    encoding: "utf8", timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  });
}
function layout() {
  shell("uiautomator dump --compressed /sdcard/classmemo-frame-layout.xml >/dev/null");
  return shell("cat /sdcard/classmemo-frame-layout.xml");
}
function coordinates(xml, label) {
  const node = xml.match(/<node\b[^>]+>/g)?.find(tag => tag.includes('content-desc="' + label + '"'));
  assert(node, "Missing visible control: " + label);
  const [, x, y, right, bottom] = node.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/).map(Number);
  return [Math.round((x + right) / 2), Math.round((y + bottom) / 2)];
}
function frameStats() {
  const raw = shell("dumpsys", "gfxinfo", packageName, "framestats");
  const value = label => {
    const match = raw.match(new RegExp("^" + label + ": (\\d+)", "m"));
    assert(match, "Missing gfxinfo metric " + label);
    return Number(match[1]);
  };
  return { frames: value("Total frames rendered"), janky: value("Janky frames"),
    p50Ms: value("50th percentile"), p95Ms: value("95th percentile"), p99Ms: value("99th percentile") };
}

const header = shell("dumpsys", "package", packageName);
const flags = header.match(/pkgFlags=\[([^\]]*)\]/)?.[1];
assert(flags && !flags.includes("DEBUGGABLE"), "Install the packaged release before measuring.");
shell("am", "force-stop", packageName);
shell("am", "start", "-W", "-n", packageName + "/.MainActivity");
await delay(2_500);
const page = layout();
const positions = Object.fromEntries(["工作台", "记录", "题库", "学生"].map(label => [label, coordinates(page, label)]));
const tap = label => "input tap " + positions[label].join(" ");
const taps = ["记录", "题库", "学生", "工作台"].map(tap).join("; sleep 0.28; ");
const tabCycle = count => shell("for n in $(seq 1 " + count + "); do " + taps + "; sleep 0.28; done");
const studentTap = tap("学生");
shell(studentTap);
await delay(500);
const roster = layout();
assert.match(roster, /搜索姓名、学号或别名/, "Students screen did not open.");
const visibleStudents = roster.match(/content-desc="[^"]*学号 [^"]+"/g)?.length || 0;
assert(visibleStudents >= 2, "Use the same populated roster in both builds.");
const [width, height] = page.match(/bounds="\[0,0\]\[(\d+),(\d+)\]"/).slice(1).map(Number);
const x = Math.round(width / 2), top = Math.round(height * .34), bottom = Math.round(height * .75);
const swipe = (from, to) => "input swipe " + [x, from, x, to, 340].join(" ");
const scroll = "for n in 1 2 3 4; do " + swipe(bottom, top) + "; sleep .24; " + swipe(top, bottom) + "; sleep .24; done";
shell(tap("工作台"));
tabCycle(3);
const rounds = [];
for (let round = 1; round <= 3; round++) {
  await delay(1800);
  const load = loadavg();
  shell("dumpsys", "gfxinfo", packageName, "reset");
  tabCycle(5);
  const tabs = frameStats();
  shell(studentTap);
  await delay(500);
  shell("dumpsys", "gfxinfo", packageName, "reset");
  shell(scroll);
  const scrolling = frameStats();
  assert(tabs.frames > 10 && scrolling.frames > 50, "No meaningful frame sample.");
  rounds.push({round, load, tabs, scrolling});
  shell(tap("工作台"));
}
console.log(JSON.stringify({serial, version: header.match(/versionName=(.+)/)?.[1]?.trim(),
  android: shell("getprop ro.build.version.release").trim(), density: shell("wm density").trim(),
  size: [width, height], taps: positions, switchDelayMs: 280, rounds}, null, 2));
