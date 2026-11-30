import fuzhou from "../../../../packages/shared/src/official-papers.json";
import regional from "../../../../packages/shared/src/regional-papers.json";
import excerpts from "../../../../packages/shared/src/exam-excerpts.json";
import maths from "../../../../packages/shared/src/high-math-papers.json";
import sections from "./exam-sections.json";
import type { Stage } from "./model";

export const paperSources = [
  ...fuzhou.map((p) => ({
    ...p,
    stage: "初中" as Stage,
    publisher: "福州市教育局",
    edition: "福建中考",
    volume: "合订本",
    region: "福建",
    grade: p.id.endsWith("general") ? "九年级" : "八年级",
    format: "官方原卷及答案",
    hasAnswers: true,
  })),
  ...regional.map((p) => ({
    ...p,
    stage: "初中" as Stage,
    edition: p.region + "中考",
    subjects: p.sections.map((s) => s.subject),
    format: p.supplements.length ? "官方原卷及独立答案" : "官方原卷及答案",
    hasAnswers: true,
  })),
  ...excerpts.map(p => ({
    ...p, stage: "高中" as Stage, grade: "高三", publisher: "山东省教育招生考试院",
    edition: "山东等级考", volume: "试题分析样稿", format: "官方解析节选", hasAnswers: false,
  })),
  ...maths.map((p) => ({
    ...p,
    stage: "高中" as Stage,
    publisher: "deekur/gaokaomath",
    edition: "普通高考数学",
    subjects: ["数学"],
    grade: "高三",
    hasAnswers: false,
  })),
];
export type PaperSource = (typeof paperSources)[number];
export function paperSupplements(id: string) {
  return regional.find((p) => p.id === id)?.supplements ?? [];
}

export interface PaperSection {
  source: string;
  subject: string;
  questionStart: number;
  questionEnd: number;
  answerStart: number;
  lastPage: number;
  answerFileId?: string;
}
export const paperSections: PaperSection[] = [
  ...sections.map((s) => ({ ...s, questionEnd: s.answerStart })),
  ...regional.flatMap((p) => p.sections.map((s) => ({ ...s, source: p.id }))),
  ...excerpts.map(p => ({source:p.id, subject:p.subjects[0], questionStart:1, questionEnd:p.pages, answerStart:p.pages, lastPage:p.pages})),
  ...maths.map((p) => ({
    source: p.id,
    subject: "数学",
    questionStart: 1,
    questionEnd: p.pages,
    answerStart: p.pages,
    lastPage: p.pages,
  })),
];
