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
export function completePhotoInbox(
  workspace: MobileWorkspace,
  drafts: QuestionData[],
  inbox?: Entity<QuestionData>,
) {
  if (
    !drafts.length ||
    drafts.some((question) => !question.stem.trim() || !question.answer.trim())
  ) {
    throw new Error("请逐题补全题干与参考答案。");
  }
  if (
    drafts.some(
      (question) =>
        ["single", "multiple"].includes(question.type) &&
        (question.options?.filter((option) => option.trim()).length || 0) < 2,
    )
  ) {
    throw new Error("每道选择题至少需要两个有效选项。");
  }
  const operations: {
    method: "entity.put" | "entity.delete";
    params: Record<string, unknown>;
  }[] = drafts.map((data) => ({
    method: "entity.put",
    params: {
      kind: "question",
      data: {
        ...data,
        reviewed: true,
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
