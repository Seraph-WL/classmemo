import {
  StudentNameMask, templateEntityId, workspaceTemplates, type Entity, type ListResult,
  type StudentData, type DesktopBridge,
} from '@classmemo/shared';
import { bridge, errorMessage, request } from './api';
import { copyFromClick } from './copy';
import type { Upstream } from './workstation/runtime';

export async function observationPrompt(text: string) {
  if (!text.trim()) throw Error('请先输入课堂原文或完成录音转写。');
  const config = workspaceTemplates(await request<Entity | null>('entity.get', { id: templateEntityId }));
  const active = config.templates.find(t => t.id === config.activeId)!;
  return [
    '请根据课堂原文整理待教师确认的观察草稿。逐条列出学生代号、客观表现和明确提及的跟进事项。无法确定归属的标为待核对，不编造事实。',
    active.body,
    text,
  ].join('\n\n');
}

// Copy is always protected, including when automatic model masking was disabled.
// Fail closed on a missing page, so a partial roster never reaches the clipboard.
export async function protectedPrompt(
  source: string,
  desktop: DesktopBridge = bridge(),
  extra: Pick<StudentData, 'name' | 'aliases'>[] = [],
) {
  const students = [...extra];
  for (let offset = 0; ; ) {
    const page = await desktop.request<ListResult<StudentData>>('entity.list', { kind:'student', offset, limit:500 });
    if (!Number.isSafeInteger(page.total) || !Array.isArray(page.items) || (!page.items.length && page.total > offset))
      throw Error('无法读取完整学生名单，本次未复制。');
    students.push(...page.items.map(s => s.data));
    offset += page.items.length;
    if (offset >= page.total) break;
  }
  const mask = new StudentNameMask(students, crypto.randomUUID());
  return mask.protect(source);
}

export async function copyPrompt(text: string): Promise<boolean> {
  try {
    if (copyFromClick(text)) return true;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

// The original assistant knows the classroom's display names. Aliases and
// students outside the current term also live in the local student database.
export function installPromptCopyProtection(u: Upstream, desktop: DesktopBridge) {
  const show = u.copyPromptModal;
  if (typeof show !== 'function') return () => {};
  let version = 0;
  u.copyPromptModal = async (text: string) => {
    const ticket = ++version;
    if (u.S.settings.ai?.mask === false) return show.call(u, text);
    const { page, modalCtx } = u.UI;
    const current = () => ticket === version && page === u.UI.page && modalCtx === u.UI.modalCtx;
    try {
      const safe = await protectedPrompt(text, desktop, u.S.classes.flatMap((c: Upstream) => c.students));
      if (current()) show.call(u, safe);
    } catch (error) {
      if (current()) u.UI.toast(errorMessage(error));
    }
  };
  return () => { version++; u.copyPromptModal = show; };
}
