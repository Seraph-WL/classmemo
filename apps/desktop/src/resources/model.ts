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

interface BrowseFilters {
  stage?: Stage;
  subject?: string;
}
export interface ResourcePreference {
  browse: BrowseFilters;
  range?: ResourceSelection;
}
export interface TeachingProfile {
  key: string;
  stage: Stage;
  subject: string;
  grade: string;
}
export interface ResourceProfile {
  teacher: TeachingProfile;
  preference: ResourcePreference;
  revision: number;
  value: ResourceSelection;
}

function gradeForStage(stage: Stage, raw: string) {
  const value = raw.trim().replace(/^小学/, "");
  if (grades[stage].includes(value)) return value;
  const junior = ["初一", "初二", "初三"].indexOf(value);
  if (stage === "初中" && junior >= 0) return grades[stage][junior];
  return grades[stage][0];
}

export function teachingSubject(stage: Stage, subject: string) {
  const aliases: Record<string, string> = {
    道法: "道德与法治", 政治: stage === "高中" ? "思想政治" : "道德与法治",
    体育: "体育与健康", 生物学: "生物", 信息: stage === "高中" ? "信息技术" : "信息科技",
  };
  return aliases[subject] || subject || defaultSelection.subject;
}

export function browseFilters(teacher: TeachingProfile, stage: Stage, subject: string): BrowseFilters {
  return {
    ...(stage !== teacher.stage && { stage }),
    ...(subject !== teacher.subject && { subject }),
  };
}

export function resourceRange(teacher: TeachingProfile, preference: ResourcePreference): ResourceSelection {
  const stage = preference.browse.stage || teacher.stage;
  const subject = preference.browse.subject || teacher.subject;
  const range = preference.range;
  if (range?.stage === stage && range.subject === subject) return range;
  return {
    ...defaultSelection,
    stage, subject,
    grade: stage === teacher.stage ? teacher.grade : grades[stage][0],
    volume: stage === "高中" ? "必修第一册" : "上册",
  };
}

async function readSetting<T>(key: string): Promise<T | undefined> {
  const id = await workstationId("extension", "settings", key);
  const row = await request<Extension<T> | null>("entity.get", { id });
  return row && !row.deletedAt ? row.data.value : undefined;
}

export async function loadResourceProfile(): Promise<ResourceProfile> {
  const [identity, school, rawStage, rawGrade] = await Promise.all([
    readSetting<{ name?: string; subject?: string }>("teacher"),
    readSetting<string>("school"), readSetting<string>("stage"), readSetting<string>("grade"),
  ]);
  const stage = stages.find(item => item === rawStage) || defaultSelection.stage;
  const teacher: TeachingProfile = {
    key: await workstationId("teacher-resources", school?.trim() || "", identity?.name?.trim() || ""),
    stage,
    grade: gradeForStage(stage, rawGrade || ""),
    subject: teachingSubject(stage, identity?.subject?.trim() || ""),
  };
  const row = await request<Extension<ResourcePreference> | null>("entity.get", {
    id: await workstationId("extension", settingsCollection, teacher.key),
  });
  const preference = row && !row.deletedAt ? row.data.value : { browse: {} };
  return { teacher, preference, value: resourceRange(teacher, preference), revision: row?.revision || 0 };
}

export async function loadResourceSelection(): Promise<ResourceSelection> {
  return (await loadResourceProfile()).value;
}

export async function saveResourcePreference(profile: ResourceProfile, preference: ResourcePreference): Promise<ResourceProfile> {
  const op = await extensionWrite(settingsCollection, profile.teacher.key, preference, profile.revision);
  const row = await request<Extension<ResourcePreference>>("entity.put", op.params);
  return { ...profile, preference, value: resourceRange(profile.teacher, preference), revision: row.revision };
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
