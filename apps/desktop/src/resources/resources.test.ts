import { expect, it } from "vitest";
import {
  entitiesToWorkbench,
  workbenchToEntities,
  type Entity,
} from "@classmemo/shared";
import { defaultSelection, extensionWrite, libraryCollection } from "./model";
import { parseBank } from "./question-bank";
import { practicePacks, practiceSheet } from "./practice";
import textbooks from "./textbooks.json";
import examIndex from "./exam-index.json";
import papers from "../../../../packages/shared/src/official-papers.json";

it("round trips a PDF and a separate answer attachment through a workstation edit", async () => {
  const value = {
    ...defaultSelection,
    type: "exam",
    source: "校内命题",
    attachmentIds: ["paper-file", "answers-file"],
    answerIds: ["answers-file"],
  };
  const put = await extensionWrite(
    libraryCollection,
    "sample",
    value,
    1,
    value.attachmentIds,
  );
  const entity = {
    id: put.params.id,
    kind: "workstation",
    data: put.params.data,
    revision: 1,
    updatedAt: "2026-11-29",
  } as Entity;
  const snapshot = entitiesToWorkbench({}, [entity]);
  const next = {
    ...snapshot,
    [libraryCollection]: { sample: { ...value, chapter: "第二章" } },
  };
  const projected = await workbenchToEntities(next, snapshot, [entity]);
  expect(projected.get(entity.id)?.data.attachmentIds).toEqual(
    value.attachmentIds,
  );
  expect(projected.get(entity.id)?.data.value.answerIds).toEqual([
    "answers-file",
  ]);
});
it("retains LaTeX, multiline CSV, quoted punctuation, answer choices and provenance", () => {
  const value = parseBank(
    '题干,答案,选项,题型,知识点,解析,来源\r\n"计算 $\\frac{1}{2}$, 写答案","A","0.5|2",单选题,分数、除法,"1/2\n等于0.5","校本 ""A"""',
    "试题.csv",
    defaultSelection,
  )[0];
  expect(value).toMatchObject({
    stem: "计算 $\\frac{1}{2}$, 写答案",
    options: ["0.5", "2"],
    type: "single",
    knowledgePoints: ["分数", "除法"],
    explanation: "1/2\n等于0.5",
    source: '校本 "A"',
    reviewed: false,
  });
  const json = parseBank(
    JSON.stringify({
      questions: [
        {
          stem: "选择",
          answer: ["A", "B"],
          type: "multiple",
          options: ["a", "b"],
          subject: "生物",
          knowledgePoints: ["观察"],
        },
      ],
    }),
    "题.json",
    defaultSelection,
  );
  expect(json[0]).toMatchObject({
    type: "multiple",
    answer: "A、B",
    subject: "生物",
    grade: defaultSelection.grade,
  });
  expect(() =>
    parseBank('stem,answer\n"题,答', "broken.csv", defaultSelection),
  ).toThrow(/双引号/);
  expect(() => parseBank("[{}]", "broken.json", defaultSelection)).toThrow(
    /题干/,
  );
});
it("separates licensed reading links, downloaded originals and offline original exercise packs", () => {
  expect(new Set(textbooks.map((book) => book.stage))).toEqual(
    new Set(["小学", "初中", "高中"]),
  );
  expect(
    textbooks.every((book) => book.url.startsWith("https://book.pep.com.cn/")),
  ).toBe(true);
  expect(new Set(examIndex.map((e) => e.year))).toEqual(
    new Set([2022, 2023, 2024, 2025, 2026]),
  );
  for (const paper of papers) {
    expect(paper.pdfUrl).toMatch(/^https:\/\/jyj.fuzhou.gov.cn\/.+\.pdf$/);
    expect(paper.sha256).toMatch(/^[a-f\d]{64}$/);
    expect(paper.bytes).toBeLessThanOrEqual(256 * 1024 * 1024);
  }
  for (const pack of practicePacks) {
    expect(pack.questions.length).toBeGreaterThanOrEqual(3);
    expect(practiceSheet(pack)).toContain("参考答案与解析");
  }
});
