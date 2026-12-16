import { afterEach, expect, it } from "vitest";
import { mountStudentGrowthTab } from "./student-growth";

afterEach(() => document.body.replaceChildren());

function drawer(role:"teacher"|"homeroom") {
  document.body.innerHTML = `<div id="drawerHost"><div class="drawer">
    <div class="tabs"><button data-tab="scores">成绩</button>
      ${role === "homeroom" ? '<button data-tab="records">成长记录</button>' : ''}
      <button data-tab="comments">评语</button>
    </div>
    <div id="drBody"></div></div></div>`;
  return document.getElementById("drBody")!;
}

it("keeps the original homeroom inputs but replaces the two separate histories with one timeline", async () => {
  const body = drawer("homeroom");
  body.innerHTML = `<div class="panel"><div class="row3">
    <div class="field"><label>类型</label><select id="recType"></select></div>
    <div class="field"><label>日期</label><input id="recDate"></div>
    <div class="field"><label>内容</label><input id="recText"></div></div>
    <button data-act="rec-add">添加记录</button></div>
    <div class="panel">旧时间线</div><div class="panel">考勤记录</div>`;
  const text = body.querySelector("#recText");
  mountStudentGrowthTab({UI:{drawerSid:"a"}, Stu:{tab:"records"}}, "a", "records", async () => "student-a");
  await Promise.resolve();
  expect(body.querySelector("#recText")).toBe(text);
  expect(body.querySelector("label[for=recText]")?.textContent).toBe("内容");
  expect(body.querySelector(".cm-growth-add > button[data-act=rec-add]")).toBeTruthy();
  expect(body.querySelector("[data-student-timeline=student-a][data-student-section=records]")).toBeTruthy();
  expect(body.textContent).not.toMatch(/旧时间线|考勤记录/);
});

it("ignores a late student lookup when a second drawer is already opening", async () => {
  const body = drawer("homeroom");
  const state = {UI:{drawerSid:"a"}, Stu:{tab:"records"}};
  mountStudentGrowthTab(state, "a", "records", async () => "student-a");
  state.UI.drawerSid = "b";
  await Promise.resolve();
  expect(body.querySelector("[data-student-timeline]")).toBeNull();
  mountStudentGrowthTab(state, "b", "records", async () => "student-b");
  await Promise.resolve();
  expect(body.querySelector("[data-student-timeline]")?.getAttribute("data-student-timeline")).toBe("student-b");
});

it("provides the same growth feed to a subject teacher without the homeroom entry form", async () => {
  const body = drawer("teacher");
  body.innerHTML = "<div>概览</div>";
  const state = {UI:{drawerSid:"a"}, Stu:{tab:"overview"}};
  mountStudentGrowthTab(state, "a", "records", async () => "student-a");
  await Promise.resolve();
  expect(state.Stu.tab).toBe("records");
  expect(document.querySelector("[aria-current=page]")?.textContent).toBe("成长与观察");
  expect(body.querySelector("[data-student-section=records]")).toBeTruthy();
  expect(body.textContent).not.toContain("概览");
});

it.each(["scores", "comments"])("retains native %s content while moving related material into its own tab", async section => {
  const body = drawer("teacher");
  body.innerHTML = "<div>原有内容</div>";
  mountStudentGrowthTab({UI:{drawerSid:"a"}, Stu:{tab:section}}, "a", section, async () => "student-a");
  await Promise.resolve();
  expect(body.firstElementChild?.textContent).toBe("原有内容");
  expect(body.querySelector("[data-student-timeline]")?.getAttribute("data-student-section")).toBe(section);
  expect(body.querySelector("[data-student-section=records]")).toBeNull();
});
