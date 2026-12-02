import type { Attachment, Entity, QuestionData } from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";

export const PHOTO_INBOX_SOURCE = "photo-inbox";
export function isPhotoInbox(data: Pick<QuestionData, "source" | "reviewed">) {
  return data.source === PHOTO_INBOX_SOURCE && data.reviewed !== true;
}
export function savePhotoInbox(
  workspace: MobileWorkspace,
  attachment: Attachment,
  input: { text?: string; existing?: Entity<QuestionData> } = {},
) {
  return workspace.request<Entity<QuestionData>>("entity.put", {
    kind: "question",
    ...(input.existing
      ? { id: input.existing.id, expectedRevision: input.existing.revision }
      : {}),
    data: {
      ...input.existing?.data,
      title: attachment.name,
      stem: input.text?.trim() ? input.text : "待识别照片",
      type: "short",
      answer: "",
      reviewed: false,
      source: PHOTO_INBOX_SOURCE,
      attachmentIds: [attachment.id],
    },
  });
}
export function reviewedQuestion(data: QuestionData): QuestionData {
  if (!data.stem.trim() || !data.answer.trim()) throw new Error("请补全题干和参考答案。");
  const { options, ...other } = data;
  if (data.type !== "single" && data.type !== "multiple") return { ...other, reviewed: true };
  const choices = (options || []).map(option => option.trim());
  while (choices.at(-1) === "") choices.pop();
  if (choices.length < 2 || choices.some(option => !option)) throw new Error("选择题至少需要两个选项，每行一个，不能留空。");
  return { ...other, options: choices, reviewed: true };
}

export function completePhotoInbox(
  workspace: MobileWorkspace,
  drafts: QuestionData[],
  inbox?: Entity<QuestionData>,
) {
  if (!drafts.length) throw new Error("请先添加题目。");
  const operations: {
    method: "entity.put" | "entity.delete";
    params: Record<string, unknown>;
  }[] = drafts.map((data) => ({
    method: "entity.put",
    params: {
      kind: "question",
      data: {
        ...reviewedQuestion(data),
        ...(inbox
          ? {
              source:
                data.source && data.source !== PHOTO_INBOX_SOURCE
                  ? data.source
                  : "拍照录题",
              attachmentIds: [
                ...new Set([
                  ...(inbox.data.attachmentIds || []),
                  ...(data.attachmentIds || []),
                ]),
              ],
            }
          : {}),
      },
    },
  }));
  if (inbox)
    operations.push({
      method: "entity.delete",
      params: { id: inbox.id, expectedRevision: inbox.revision },
    });
  return workspace.request("entity.batch", { operations });
}
