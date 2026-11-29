import {
  WORKBENCH_NAMESPACE,
  workstationId,
  type CurriculumRange,
  type Entity,
  type ListResult,
  type QuestionData,
} from "@classmemo/shared";
import { request } from "../api";

export const stages = ["小学", "初中", "高中"] as const;
export type Stage = (typeof stages)[number];
export const grades: Record<Stage, string[]> = {
  小学: ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级"],
  初中: ["七年级", "八年级", "九年级"],
  高中: ["高一", "高二", "高三"],
};
const common = ["语文", "数学", "英语", "体育与健康", "音乐", "美术", "劳动"];
export const subjects: Record<Stage, string[]> = {
  小学: [...common, "科学", "道德与法治", "信息科技"],
  初中: [
    ...common,
    "道德与法治",
    "历史",
    "地理",
    "物理",
    "化学",
    "生物",
    "科学",
    "信息科技",
    "日语",
    "俄语",
  ],
  高中: [
    ...common,
    "思想政治",
    "历史",
    "地理",
    "物理",
    "化学",
    "生物",
    "信息技术",
    "通用技术",
    "日语",
    "俄语",
    "德语",
    "法语",
    "西班牙语",
  ],
};
export type TeachingRange = Omit<
  CurriculumRange,
  "resourceIds" | "questionIds"
>;
export interface ResourceSelection extends TeachingRange {
  lessonId?: string;
  questionIds: string[];
  resourceIds: string[];
}
export type ResourceType = "textbook" | "exam" | "practice" | "reference";
export interface LibraryResource extends TeachingRange {
  title: string;
  type: ResourceType;
  source: string;
  sourceUrl?: string;
  year?: number;
  region?: string;
  attachmentIds: string[];
  answerIds: string[];
  questionIds: string[];
  packId?: string;
  paperId?: string;
}
export type Extension<T> = Entity<{
  namespace: typeof WORKBENCH_NAMESPACE;
  collection: string;
  key: string;
  value: T;
  attachmentIds?: string[];
}>;
export const defaultSelection: ResourceSelection = {
  stage: "初中",
  subject: "数学",
  grade: "七年级",
  edition: "人教版",
  volume: "上册",
  chapter: "",
  knowledgePoints: [],
  syllabus: "",
  questionIds: [],
  resourceIds: [],
};
export const libraryCollection = "teachingResources";
const settingsCollection = "teachingPreferences";

export function teachingRange(value: ResourceSelection): TeachingRange {
  const {
    stage,
    subject,
    grade,
    edition,
    volume,
    chapter,
    knowledgePoints,
    syllabus,
  } = value;
  return {
    stage,
    subject,
    grade,
    edition,
    volume,
    chapter,
    knowledgePoints,
    syllabus,
  };
}
export function rangeLabel(data: TeachingRange) {
  return [data.subject, data.grade, data.edition, data.volume, data.chapter]
    .filter(Boolean)
    .join(" · ");
}
export async function extensionWrite<T>(
  collection: string,
  key: string,
  value: T,
  revision: number,
  attachmentIds?: string[],
) {
  const id = await workstationId("extension", collection, key);
  return {
    method: "entity.put",
    params: {
      id,
      kind: "workstation",
      expectedRevision: revision,
      data: {
        namespace: WORKBENCH_NAMESPACE,
        collection,
        key,
        value,
        ...(attachmentIds?.length ? { attachmentIds } : {}),
      },
    },
  };
}

export async function loadSelectionRecord() {
  return request<Extension<ResourceSelection> | null>("entity.get", {
    id: await workstationId("extension", settingsCollection, "current"),
  });
}
export async function loadResourceSelection(): Promise<ResourceSelection> {
  const row = await loadSelectionRecord();
  return row && !row.deletedAt
    ? { ...defaultSelection, ...row.data.value }
    : { ...defaultSelection };
}
export async function saveResourceSelection(
  value: ResourceSelection,
  revision: number,
) {
  const op = await extensionWrite(
    settingsCollection,
    "current",
    value,
    revision,
  );
  return request<Extension<ResourceSelection>>("entity.put", op.params);
}
export async function listResources(): Promise<Extension<LibraryResource>[]> {
  const records: Extension<LibraryResource>[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await request<ListResult<Extension<LibraryResource>["data"]>>(
      "entity.list",
      {
        kind: "workstation",
        filters: { collection: libraryCollection },
        offset,
        limit: 100,
      },
    );
    records.push(...page.items);
    if (offset + page.items.length >= page.total || page.items.length === 0)
      return records;
  }
}

export async function storeResource(
  value: LibraryResource,
  key = crypto.randomUUID() as string,
  revision = 0,
) {
  const op = await extensionWrite(
    libraryCollection,
    key,
    value,
    revision,
    value.attachmentIds,
  );
  return request<Extension<LibraryResource>>("entity.put", op.params);
}
export async function installPractice(pack: {
  id: string;
  title: string;
  range: TeachingRange;
  questions: QuestionData[];
}) {
  const source = "ClassMemo 原创练习 · " + pack.title;
  const questions = await Promise.all(
    pack.questions.map(async (question, i) => {
      const id = await workstationId("practice-question", pack.id, String(i));
      const existing = await request<Entity<QuestionData> | null>(
        "entity.get",
        { id },
      );
      return {
        existing,
        op: {
          method: "entity.put",
          params: {
            kind: "question",
            id,
            expectedRevision: existing?.revision || 0,
            data: {
              ...question,
              subject: pack.range.subject,
              grade: pack.range.grade,
              source,
              teachingRange: pack.range,
              reviewed: true,
            },
          },
        },
      };
    }),
  );
  const value: LibraryResource = {
    ...pack.range,
    title: pack.title,
    type: "practice",
    source,
    attachmentIds: [],
    answerIds: [],
    questionIds: questions.map((q) => q.op.params.id),
    packId: pack.id,
  };
  const resource = await extensionWrite(libraryCollection, pack.id, value, 0);
  return request("entity.batch", {
    operations: [
      ...questions
        .filter((q) => !q.existing || q.existing.deletedAt)
        .map((q) => q.op),
      resource,
    ],
  });
}

export async function loadTeacher() {
  const id = await workstationId("extension", "settings", "teacher");
  return request<Extension<{
    name?: string;
    gender?: string;
    subject?: string;
  }> | null>("entity.get", { id });
}
export async function setTeacherSubject(subject: string) {
  const previous = await loadTeacher();
  const op = await extensionWrite(
    "settings",
    "teacher",
    { ...(previous?.data.value || { name: "老师", gender: "F" }), subject },
    previous?.revision || 0,
  );
  return request("entity.put", op.params);
}
