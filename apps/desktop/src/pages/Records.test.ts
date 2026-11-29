import { expect, it } from "vitest";
import type { RecordData } from "@classmemo/shared";
import { mergeRecordEdit } from "./Records";

const base: RecordData = { source: "recording", status: "pending", attachmentId: "original", text: "第一段", transcript: "第一段" };
it("preserves teacher corrections and pending observations when a transcript finishes", () => {
  const edit = { ...base, text: "教师校正的第一段", observationDraft: { observations: [{ summary: "举手发言" }] } };
  const latest = { ...base, text: "第一段、第二段", transcript: "第一段、第二段" };
  expect(mergeRecordEdit(base, edit, latest)).toEqual({ ...edit, transcript: latest.transcript });
});
it("does not silently resolve two competing teacher edits or hide a draft in an archived record", () => {
  expect(mergeRecordEdit(base, { ...base, title: "本机" }, { ...base, title: "另一台" })).toBeUndefined();
  expect(mergeRecordEdit(base, { ...base, observationDraft: { observations: [{summary:"待确认"}] } }, { ...base, status:"confirmed" })).toBeUndefined();
});
