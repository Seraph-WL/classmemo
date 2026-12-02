import type { Attachment, Task } from "@classmemo/shared";
import type { MobileWorkspace } from "../data/contracts";

export class AudioSubmissionError extends Error {
  constructor(
    message: string,
    public attachment: Attachment,
  ) {
    super(message);
    this.name = "AudioSubmissionError";
  }
}
export async function importAudioFile(
  workspace: MobileWorkspace,
  input: {
    uri: string;
    name: string;
    mimeType: string;
    classId?: string;
    providerId?: string;
    source?: "import" | "recording";
  },
): Promise<{ attachment: Attachment; task: Task }> {
  const attachment = await workspace.importAttachment(
    input.uri,
    input.name,
    input.mimeType,
  );
  try {
    const task = await retryAudioAttachment(
      workspace,
      attachment.id,
      input.classId,
      input.providerId,
      undefined,
      input.source,
    );
    return { attachment, task };
  } catch (error) {
    throw new AudioSubmissionError(
      `原始音频已保存。${error instanceof Error ? error.message : "转写任务提交失败，请重试。"}`,
      attachment,
    );
  }
}
export function retryAudioAttachment(
  workspace: MobileWorkspace,
  attachmentId: string,
  classId?: string,
  providerId?: string,
  recordId?: string,
  source?: "import" | "recording",
): Promise<Task> {
  return workspace.request<Task>("audio.import", {
    attachmentId,
    ...(source && { source }),
    ...(classId ? { classId } : {}),
    ...(providerId ? { providerId } : {}),
    ...(recordId ? { recordId } : {}),
  });
}
