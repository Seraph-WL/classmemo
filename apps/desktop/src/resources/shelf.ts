import {
  workstationId,
  type Entity,
  type QuestionData,
  type PaperData,
} from "@classmemo/shared";
import type { PracticePack } from "./practice";
import type { TeachingRange } from "./model";
import { request } from "../api";
import datasets from "../../../../packages/shared/src/exam-datasets.json";

export type Dataset = (typeof datasets)[number];
export type PickedQuestion = {
  key: string;
  id: () => Promise<string>;
  data: QuestionData;
  prepare?: () => Promise<QuestionData>;
  points: number;
  year?: number;
};

export function practiceRows(pack: PracticePack): PickedQuestion[] {
  return pack.questions.map(({ practiceKey, ...question }, index) => ({
    key: pack.id + "/" + (practiceKey ?? index),
    id: () => workstationId("practice-question", pack.id, practiceKey ?? String(index)),
    data: {
      ...question,
      subject: pack.range.subject,
      grade: pack.range.grade,
      reviewed: true,
      source: question.source || "ClassMemo 原创练习 · " + pack.title,
      teachingRange: pack.range,
    },
    points: 5,
  }));
}

interface Transcription {
  year: string | number;
  category: string;
  question: string;
  answer: string[];
  analysis?: string;
  score?: number;
}

export function splitChoice(
  stem: string,
  answers: string[],
): Pick<QuestionData, "stem" | "type" | "answer" | "options"> {
  const answer = answers.join("、");
  if (answers.length !== 1 || !/^[A-D]{1,4}$/.test(answer))
    return { stem, answer, type: "short" };
  const markers = [...stem.matchAll(/(?:^|\s)([A-D])[.．、]\s*/gu)];
  if (markers.map((m) => m[1]).join("") !== "ABCD")
    return { stem, answer, type: "short" };
  const options = markers.map((m, i) =>
    stem
      .slice(m.index! + m[0].length, markers[i + 1]?.index ?? stem.length)
      .trim(),
  );
  if (options.some((text) => !text)) return { stem, answer, type: "short" };
  return {
    stem: stem.slice(0, markers[0].index).trim(),
    options,
    answer,
    type: answer.length === 1 ? "single" : "multiple",
  };
}

export function examRows(dataset: Dataset, payload: string): PickedQuestion[] {
  const examples = JSON.parse(payload).example as Transcription[];
  return dataset.indices.map((index) => {
    const item = examples[index];
    if (!item?.question?.trim() || !Array.isArray(item.answer))
      throw new Error("真题材料格式与目录不一致。");
    const stem = item.question.trim();
    // A reading passage may include several numbered questions. Keep the passage, options, and answers together.
    const question = splitChoice(stem, item.answer.map(String));
    const source =
      item.year +
      " 年高考 · " +
      item.category +
      " · " +
      dataset.subject +
      " · OpenLMLab/" +
      dataset.repo +
      " · 记录 " +
      (index + 1) +
      "\nhttps://github.com/OpenLMLab/" +
      dataset.repo +
      "/blob/" +
      dataset.ref +
      "/" +
      dataset.path;
    const range: TeachingRange = {
      subject: dataset.subject,
      stage: "高中",
      grade: "高三",
      edition: "高考真题",
      volume: String(item.year),
      chapter: dataset.title,
      syllabus: "",
      knowledgePoints: [],
    };
    return {
      key: dataset.id + "/" + index,
      id: () => workstationId("exam-transcription", dataset.id, String(index)),
      data: {
        ...question,
        explanation: item.analysis?.trim() || undefined,
        source,
        subject: dataset.subject,
        grade: "高三",
        teachingRange: range,
        reviewed: false,
      },
      points:
        Math.max(1, Number(item.score) || 5) * Math.max(1, item.answer.length),
      year: Number(item.year),
    };
  });
}

export async function putPicks(rows: PickedQuestion[], title?: string) {
  if (!rows.length || rows.length > 100)
    throw new Error("请选择 1 至 100 道题。");
  const entries = await Promise.all(
    rows.map(async (row) => {
      const id = await row.id();
      const previous = await request<Entity<QuestionData> | null>(
        "entity.get",
        { id },
      );
      return {
        id,
        previous,
        row,
        question: previous && !previous.deletedAt ? previous.data : {...row.data, reviewed:true},
      };
    }),
  );
  for (const entry of entries) {
    if ((!entry.previous || entry.previous.deletedAt) && entry.row.prepare) {
      entry.question = { ...await entry.row.prepare(), reviewed: true };
    }
  }
  const operations: { method: string; params: Record<string, unknown> }[] =
    entries
      .filter((e) => !e.previous || e.previous.deletedAt)
      .map((e) => ({
        method: "entity.put",
        params: {
          kind: "question",
          id: e.id,
          expectedRevision: e.previous?.revision || 0,
          data: e.question,
        },
      }));
  if (title !== undefined) {
    if (!title.trim()) throw new Error("请填写试卷名称。");
    const subjects = [
      ...new Set(entries.map((e) => e.question.subject).filter(Boolean)),
    ];
    const paper: PaperData = {
      title: title.trim(),
      subject: subjects.join("、"),
      items: entries.map((e) => ({
        questionId: e.id,
        points: e.row.points,
        question: e.question,
      })),
    };
    operations.push({
      method: "entity.put",
      params: {
        kind: "paper",
        id: crypto.randomUUID(),
        expectedRevision: 0,
        data: paper,
      },
    });
  }
  if (operations.length) await request("entity.batch", { operations });
  return entries.map((e) => e.id);
}
