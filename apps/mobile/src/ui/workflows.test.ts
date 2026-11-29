import assert from "node:assert/strict";
import test from "node:test";
import type { Attachment, Task } from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";
import {
  AudioSubmissionError,
  importAudioFile,
  retryAudioAttachment,
} from "./workflows";

function fixture() {
  const files: Attachment[] = [];
  const requests: Record<string, unknown>[] = [];
  let unavailable = false;
  const workspace = {
    importAttachment: async (_uri: string, name: string, mimeType: string) => {
      const attachment: Attachment = {
        id: `file-${files.length}`,
        name,
        mimeType,
        size: 123,
        sha256: "saved-hash",
        createdAt: "2026-11-29",
      };
      files.push(attachment);
      return attachment;
    },
    request: async <T>(method: string, params: Record<string, unknown>) => {
      requests.push(params);
      assert.equal(method, "audio.import");
      assert.ok(
        files.some((file) => file.id === params.attachmentId),
        "audio is durable before transcription",
      );
      if (unavailable) throw new Error("语音服务暂时不可用");
      return {
        id: "task-1",
        kind: "asr",
        status: "queued",
        progress: 0,
        createdAt: "",
        updatedAt: "",
        result: { recordId: "record-1" },
      } as T;
    },
  } as unknown as MobileWorkspace;
  return {
    files,
    requests,
    workspace,
    setUnavailable: (value: boolean) => {
      unavailable = value;
    },
  };
}

test("native audio is copied into the workspace before a transcription task is submitted", async () => {
  const state = fixture();
  const result = await importAudioFile(state.workspace, {
    uri: "file:///capture.m4a",
    name: "课堂录音.m4a",
    mimeType: "audio/mp4",
    classId: "class-a",
  });
  assert.equal(state.files.length, 1);
  assert.equal(result.attachment.name, "课堂录音.m4a");
  assert.equal(result.task.status, "queued");
});
test("retrying a partial transcription updates its existing record without sending a replacement body", async () => {
  const state = fixture();
  const saved = await state.workspace.importAttachment(
    "file:///capture.m4a",
    "课堂录音.m4a",
    "audio/mp4",
  );
  await retryAudioAttachment(
    state.workspace,
    saved.id,
    "class-a",
    "asr-model",
    "original-record",
  );
  assert.equal(state.requests[0].recordId, "original-record");
  assert.equal(state.requests[0].attachmentId, saved.id);
  assert.equal(state.requests[0].text, undefined);
  assert.equal(state.files.length, 1);
});
test("a rejected transcription preserves the saved attachment and exposes it for retry", async () => {
  const state = fixture();
  state.setUnavailable(true);
  try {
    await importAudioFile(state.workspace, {
      uri: "file:///capture.m4a",
      name: "课堂录音.m4a",
      mimeType: "audio/mp4",
    });
    assert.fail("expected failed service");
  } catch (error) {
    assert.ok(error instanceof AudioSubmissionError);
    assert.equal(error.attachment.id, state.files[0].id);
    assert.match(error.message, /原始音频已保存/);
  }
  assert.equal(state.files.length, 1);
});
test("retrying a saved attachment does not recopy or lose the original recording", async () => {
  const state = fixture();
  state.setUnavailable(true);
  let saved!: Attachment;
  try {
    await importAudioFile(state.workspace, {
      uri: "file:///capture.m4a",
      name: "课堂录音.m4a",
      mimeType: "audio/mp4",
    });
  } catch (error) {
    assert.ok(error instanceof AudioSubmissionError);
    saved = error.attachment;
  }
  state.setUnavailable(false);
  const task = await retryAudioAttachment(state.workspace, saved.id, "class-a");
  assert.equal(task.status, "queued");
  assert.equal(state.files.length, 1);
});
