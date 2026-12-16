import { expect, it } from "vitest";
import type { TeacherCollaborationResult } from "@classmemo/shared";
import { attendanceEntries, collaborationEntries, feedPage, feedWindow, pageSize, type Activity, type GrowthEntry } from "./student-feed";

it("keeps class-scoped attendance for the selected student and never infers presence", () => {
  const student = {id:"1"};
  const actual = attendanceEntries({
    classes:[{id:"b", name:"选修", students:[student]}, {id:"a", name:"三班", students:[student]}],
    settings:{hr:"a"},
    attendance:{"2026-12-02":{"1":"late"}, "2026-12-03":{"2":"absent"}, "2026-12-04":{"1":"present"}},
    attendanceByClass:{"2026-12-02":{a:{"1":"leave"}, b:{"1":"absent", "2":"present"}}},
  }, student.id);
  expect(actual).toMatchObject([
    {date:"2026-12-02", className:"三班", status:"请假"},
    {date:"2026-12-02", className:"选修", status:"缺勤"},
    {date:"2026-12-04", className:"三班", status:"出勤"},
  ]);
});

it("matches incoming and outgoing messages by student id, even for namesakes", () => {
  const items = ["1","2"].map(studentId => ({id:"msg-"+studentId, date:"2026-12-15", studentId, studentName:"小雨"}));
  const state = {items, memberships:[{id:"m",homeroomName:"王老师"}], outbox:items.map(item => ({...item, membershipId:"m"}))};
  expect(collaborationEntries(state as TeacherCollaborationResult, "1")).toMatchObject([
    {kind:"incoming", id:"incoming:msg-1"},
    {kind:"outgoing", id:"outgoing:msg-1", recipient:"王老师"},
  ]);
});

it("interleaves all sources across page boundaries without repeating or omitting an item", () => {
  const date = (i:number) => new Date(Date.UTC(2026,11,31-i)).toISOString();
  const native: GrowthEntry[] = Array.from({length:127}, (_,i) => ({
    id:"event-" + i, kind:"event", updatedAt:date(0), revision:1, data:{summary:"观察", occurredAt:date(i*2)},
  }));
  const extras: Activity[] = Array.from({length:33}, (_,i) => ({
    id:"attendance-" + i, kind:"attendance", date:date(i*7 + 1), status:"迟到",
  }));
  // Match the stable SQLite ordering for activities from the same day.
  const expected = [...native, ...extras].sort((a,b) => {
    const time = (item:GrowthEntry | Activity) => Date.parse("date" in item ? item.date : item.kind === "event" ? item.data.occurredAt! : item.updatedAt);
    return time(b)-time(a);
  });
  const actual = [];
  for (let page = 0; page < Math.ceil(expected.length / pageSize); page++) {
    const {start, end} = feedWindow(page, extras.length);
    const result = feedPage(page, {items:native.slice(start, end), total:native.length, start}, extras);
    expect(result.total).toBe(expected.length);
    actual.push(...result.items);
  }
  expect(actual).toEqual(expected);
});
