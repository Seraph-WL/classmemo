import { expect, it } from "vitest";
import {
  entitiesToWorkbench,
  workbenchToEntities,
  type Entity,
} from "@classmemo/shared";
import { defaultSelection, extensionWrite, libraryCollection, type Extension, type LibraryResource } from "./model";
import { parseBank } from "./question-bank";
import { practicePacks, practiceSheet } from "./practice";
import textbooks from "./textbooks.json";
import examIndex from "./exam-index.json";
import papers from "../../../../packages/shared/src/official-papers.json";

import curriculumFiles from "../../../../packages/shared/src/curriculum-downloads.json";
import mainlandFiles from "../../../../packages/shared/src/mainland-textbooks.json";
import {
  curriculumReferences,
  findLocalBook,
  mainlandBooks,
  matchBooks,
  pepBooks,
} from "./textbook-model";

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

it("retains individual choice types and leaves a passage with several answers together", async () => {
  const { splitChoice } = await import("./shelf");
  const single = splitChoice("选出一个质数。\nA. 4\tB. 6\nC. 7\tD. 8", ["C"]);
  expect(single).toEqual({
    stem: "选出一个质数。",
    type: "single",
    options: ["4", "6", "7", "8"],
    answer: "C",
  });
  expect(
    splitChoice("Select even numbers. A．2 B．3 C．4 D．5", ["AC"]),
  ).toMatchObject({ type: "multiple", answer: "AC" });
  const passage =
    "Read the passage.\n1. Why? A. w B. x C. y D. z\n2. When? A. a B. b C. c D. d";
  expect(splitChoice(passage, ["B", "D"])).toEqual({
    type: "short",
    stem: passage,
    answer: "B、D",
  });
});

it("keeps original material unique and offers source-locked dataset and exam selections", async () => {
  const { default: sets } = await import(
    "../../../../packages/shared/src/exam-datasets.json"
  );
  const { default: sections } = await import("./exam-sections.json");
  const { default: crops } = await import("./exam-crops.json");
  expect(new Set(practicePacks.map((p) => p.id)).size).toBe(
    practicePacks.length,
  );
  expect(
    new Set(practicePacks.flatMap((p) => p.questions.map((q) => q.stem))).size,
  ).toBeGreaterThan(140);
  expect(sets.reduce((n, s) => n + s.indices.length, 0)).toBeGreaterThan(2000);
  expect(new Set(sets.map((s) => s.subject)).size).toBe(9);
  for (const set of sets) {
    expect(set.ref).toMatch(/^[a-f0-9]{40}$/);
    expect(set.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(
      Object.values(set.years).reduce<number>(
        (n, count) => n + (count || 0),
        0,
      ),
    ).toBe(set.indices.length);
  }
  for (const c of crops) {
    const s = sections.find(
      (s) => s.subject === c.subject && s.source === c.source,
    )!;
    expect(c.page).toBeGreaterThanOrEqual(s.questionStart);
    expect(c.page).toBeLessThan(s.answerStart);
    expect(c.top).toBeLessThan(c.bottom);
    expect(c.answer).toMatch(/^[A-D]$/);
  }
});


it("separates publisher PDFs, publisher reader entries and regional supplements", () => {
  expect(new Set(mainlandFiles.map((file) => file.id)).size).toEqual(mainlandFiles.length);
  expect(new Set(mainlandFiles.map((file) => file.sha256)).size).toEqual(mainlandFiles.length);
  for (const file of mainlandFiles) {
    expect(file.pages).toBeGreaterThan(12);
    expect(file.bytes).toBeGreaterThan(1024);
    expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(new URL(file.sourceUrl).protocol).toBe("https:");
    expect(file.usage).toBeTruthy();
  }
  for (const file of curriculumFiles.filter((item) => item.kind === "课程标准")) {
    expect(file.pdfUrl).toMatch(/^https?:\/\/www\.moe\.gov\.cn\/srcsite\/A26\/s8001\/202204\/W\d+\.pdf$/);
    expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
  }
  const defaults = [...mainlandBooks, ...pepBooks];
  expect(defaults.every((book) => book.region === "内地")).toBe(true);
  expect(curriculumReferences.some((book) => book.region === "其他地区")).toBe(true);
  expect(pepBooks.every((book) => !book.downloadId)).toBe(true);
  expect(pepBooks.some((book) => book.pages && book.pages > 50)).toBe(true);
  const options = { all: true, query: "语文 一年级 上册", grade: "", edition: "", access: "" };
  const chinese = matchBooks(defaults, defaultSelection, options);
  expect(chinese.some((book) => book.bookUrl?.includes("1211001101241"))).toBe(true);
  const download = matchBooks(defaults, defaultSelection, {
    all: false,
    query: "",
    grade: "七年级",
    edition: "湘教版",
    access: "本机 PDF",
  });
  expect(download.map((book) => book.title)).toEqual(["湘教版数学七年级下"]);
});


it("keeps each stage and subject of the shared arts standard separate and reuses matching legacy records", () => {
  const books = [...mainlandBooks, ...pepBooks, ...curriculumReferences];
  expect(new Set(books.map((book) => book.key)).size).toBe(books.length);
  const arts = curriculumReferences.filter((book) => book.downloadId === "standard-15");
  expect(arts).toHaveLength(4);
  const music = arts.find((book) => book.stage === "初中" && book.subject === "音乐")!;
  const art = arts.find((book) => book.stage === "初中" && book.subject === "美术")!;
  const row = (key: string, subject: string) => ({
    data: { key, value: { stage: "初中", subject } },
  } as Extension<LibraryResource>);
  const legacyMusic = row("standard-15-初中", "音乐");
  const localArt = row(art.key, "美术");
  expect(findLocalBook(music, [legacyMusic])).toBe(legacyMusic);
  expect(findLocalBook(art, [legacyMusic])).toBeUndefined();
  expect(findLocalBook(art, [legacyMusic, localArt])).toBe(localArt);
});
