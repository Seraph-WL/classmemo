import { taxonomySubjects, type TaxonomySubject, type TaxonomyTopic } from "@classmemo/shared";
import type { ResourceSelection } from "./model";

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

function chapterName(value: string) {
  return normalize(value)
    .replace(/第[一二三四五六七八九十百零〇\d]+(?:章|单元|节|课)|[一二三四五六七八九十\d]+年级|[七八九][上下]|(?:选择性必修|选必|必修)[第一二三四五六七八九十\d上中下]*册?|[上中下全]册/g, "")
    .replace(/^\d+(?:\.\d+)+|\d+(?:\.\d+)+$/g, "")
    .replace(/[\s·：:、-]/g, "");
}

export function matchingRangeTopics(
  topics: TaxonomyTopic[], subject: TaxonomySubject, range: ResourceSelection,
) {
  if (taxonomySubjects[subject] !== range.subject) return [];
  const points = range.knowledgePoints.map(raw => ({ raw, term: normalize(raw) })).filter(p => p.term);
  const chapter = chapterName(range.chapter);
  return topics.flatMap(topic => {
    if (topic.stage !== range.stage) return [];
    const name = normalize(topic.name);
    const id = normalize(topic.id);
    const exact = points.find(p => name === p.term || id === p.term);
    const point = exact || points.find(p => p.term.length >= 2 && name.includes(p.term));
    const matchesChapter = chapter.length >= 2 && chapterName(topic.chapter).includes(chapter);
    if (!point && !matchesChapter) return [];
    return [{
      topic, reason: point ? "备课知识点 · " + point.raw : "备课章节 · " + range.chapter,
      rank: exact ? 0 : point ? 1 : 2,
    }];
  }).sort((a, b) => a.rank - b.rank ||
    Number(b.topic.grade === range.grade) - Number(a.topic.grade === range.grade));
}
