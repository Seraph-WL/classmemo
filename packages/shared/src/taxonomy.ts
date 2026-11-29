import type { CurriculumRange, QuestionData } from "./domain";

export const taxonomySubjects = {
  math: "数学", chinese: "语文", english: "英语", physics: "物理",
  chemistry: "化学", biology: "生物", history: "历史", geography: "地理",
  morality: "道德与法治", science: "科学", politics: "思想政治",
} as const;
export type TaxonomySubject = keyof typeof taxonomySubjects;
export const taxonomyRepo = "https://github.com/xiaoyang111222/cn-math-taxonomy";
export const taxonomyLicense = "https://creativecommons.org/licenses/by-nc/4.0/";
export type TaxonomyAction = "status" | "check" | "load" | "update" | "rollback";
export interface TaxonomyTopic {
  id: string; name: string; stage: CurriculumRange["stage"]; grade: string; volume: string; chapter: string;
  domain: string; description: string; mastery: string[]; standards: string[];
  prerequisites: { id: string; name: string; strength: string }[];
}
export interface TaxonomyQuestion {
  id: string; topicId: string; stem: string; type: QuestionData["type"];
  answer: string; options?: string[]; explanation: string; difficulty: QuestionData["difficulty"];
  figures: { label: string; svg: string }[];
}
export interface TaxonomyResult {
  installed?: boolean; version: string; commit: string; previous?: string; available?: string;
  topics?: TaxonomyTopic[]; questions?: TaxonomyQuestion[];
}
