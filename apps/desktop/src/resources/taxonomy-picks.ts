import { taxonomyLicense, taxonomyRepo, taxonomySubjects, workstationId, type QuestionData, type TaxonomySubject,
  type TaxonomyQuestion, type TaxonomyTopic } from "@classmemo/shared";
import type { PickedQuestion } from "./shelf";
import { saveFigures } from "./taxonomy-figures";

export function taxonomyPick(subject: TaxonomySubject, topic: TaxonomyTopic, raw: TaxonomyQuestion,
  version: string, commit: string): PickedQuestion {
  const title = taxonomySubjects[subject];
  const data: QuestionData = {
    stem: raw.stem, answer: raw.answer, options: raw.options, type: raw.type, explanation: raw.explanation,
    subject: title, grade: topic.grade, knowledgePoints: [topic.name], difficulty: raw.difficulty, reviewed: false,
    teachingRange: { stage: topic.stage, subject: title, grade: topic.grade, chapter: topic.chapter,
      edition: "知识图谱", volume: topic.volume, knowledgePoints: [topic.name], syllabus: topic.standards.join("、") },
    externalSource: { repository: taxonomyRepo, version, commit, recordId: raw.id, topicId: topic.id },
    source: ["xiaoyang111222/cn-math-taxonomy · " + version + " · " + raw.id,
      taxonomyRepo + "/blob/" + commit + "/data/questions/" + subject + ".json",
      "CC BY-NC 4.0 · " + taxonomyLicense + " · AI 诊断练习，ClassMemo 转换题型与配图。"].join("\n"),
  };
  return { data, key: "cn-math-taxonomy/" + subject + "/" + raw.id,
    id: () => workstationId("cn-math-taxonomy", subject, raw.id),
    points: 5,
    prepare: raw.figures.length ? async () => ({ ...data, figureAttachmentIds: await saveFigures(raw) }) : undefined };
}
