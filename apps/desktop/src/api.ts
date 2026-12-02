import type {
  DesktopBridge,
  Entity,
  EntityKind,
  RpcMethod,
} from "@classmemo/shared";

declare global {
  interface Window {
    classmemo: DesktopBridge;
  }
}

export function bridge(): DesktopBridge {
  if (!window.classmemo)
    throw new Error("此工作台需要从 ClassMemo 桌面应用打开。");
  return window.classmemo;
}
export function request<T>(
  method: RpcMethod,
  params: Record<string, unknown> = {},
): Promise<T> {
  return bridge().request<T>(method, params);
}
export function putEntity<T>(
  kind: EntityKind,
  data: T,
  original?: Entity<T> | null,
): Promise<Entity<T>> {
  return request<Entity<T>>("entity.put", {
    kind,
    data,
    ...(original
      ? { id: original.id, expectedRevision: original.revision }
      : {}),
  });
}
export function errorMessage(error: unknown): string {
  if (error instanceof Error)
    return error.message.replace(
      /^Error invoking remote method '[^']+': (Error: )?/,
      "",
    );
  if (typeof error === "object" && error && "message" in error)
    return String(error.message);
  return typeof error === "string" ? error : "操作未完成，请稍后重试。";
}
export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function displayDate(value?: string, withTime = false): string {
  if (!value) return "未设置";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + "T12:00:00" : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(
    "zh-CN",
    withTime
      ? {
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }
      : { month: "numeric", day: "numeric" },
  );
}
export function todoDeadline(due: string, now: Date) {
  const allDay = /^\d{4}-\d{2}-\d{2}$/.test(due);
  const when = new Date(allDay ? due + "T12:00:00" : due);
  if (Number.isNaN(when.getTime())) return { overdue: false, label: due };
  const today = localDate(now);
  const day = localDate(when);
  const overdue = allDay ? day < today : when.getTime() < now.getTime();
  const time = allDay ? "" : " " + when.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  const date = day === today ? (overdue ? "今天" : "今天到期") : displayDate(due);
  return { overdue, label: (overdue ? "已逾期 · " : "") + date + time };
}

export function weekDates(anchor = new Date()): Date[] {
  const start = new Date(anchor);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(day.getDate() + index);
    return day;
  });
}
export function shortText(text: string, max = 50): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}
export function lines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}
export function tags(value: string): string[] {
  return value
    .split(/[，,、\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
export const kindLabels: Record<EntityKind, string> = {
  class: "班级",
  student: "学生",
  record: "记录",
  event: "观察",
  todo: "待办",
  question: "习题",
  paper: "试卷",
  lesson: "课程",
  assessment: "测评",
  score: "成绩",
  attendance: "考勤",
  workstation: "工作台扩展",
};
export const questionTypes = {
  single: "单选题",
  multiple: "多选题",
  fill: "填空题",
  short: "简答题",
  essay: "论述题",
};
export const difficultyLabels = { easy: "基础", medium: "适中", hard: "进阶" };
export const capabilityLabels = {
  asr: "语音转写",
  tts: "语音朗读",
  text: "文本理解",
  vision: "视觉识别",
};
