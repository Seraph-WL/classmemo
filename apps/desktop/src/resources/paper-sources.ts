import fuzhou from "../../../../packages/shared/src/official-papers.json";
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
export const paperSections = [
  ...sections,
  ...maths.map((p) => ({
    source: p.id,
    subject: "数学",
    questionStart: 1,
    answerStart: p.pages,
    lastPage: p.pages,
  })),
];
