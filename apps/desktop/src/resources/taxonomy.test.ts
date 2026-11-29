import { expect, it } from "vitest";
import { taxonomyRepo, type TaxonomyTopic, type TaxonomyQuestion } from "@classmemo/shared";
import { taxonomyPick } from "./taxonomy-picks";
import { figureImage } from "./taxonomy-figures";

const sample: TaxonomyTopic = { id: "topic", name: "示例", stage: "初中", grade: "八年级", volume: "上册",
  chapter: "第一章", domain: "数学", description: "说明", mastery: [], standards: [], prerequisites: [] };
const row: TaxonomyQuestion = { id: "topic_q1", topicId: "topic", type: "fill", answer: "1",
  figures: [], stem: "原创测试题", explanation: "解析", difficulty: "easy" };
it("anchors the bank identity to the upstream record and keeps the chosen revision as provenance", async () => {
  const first = taxonomyPick("math", sample, row, "v2026.11.27", "a".repeat(40));
  const after = taxonomyPick("math", sample, {...row, stem:"上游修改"}, "v2026.12.04", "b".repeat(40));
  expect(await first.id()).toBe(await after.id());
  expect(first.data.externalSource).toMatchObject({repository:taxonomyRepo, recordId:row.id, version:"v2026.11.27"});
  expect(after.data.source).toContain("CC BY-NC 4.0");
  expect(first.data.teachingRange).toMatchObject({grade:"八年级", volume:"上册", knowledgePoints:["示例"]});
});
it("renders only supported static shapes in upstream figures", () => {
  const svg = (child: string) => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 50">' + child + '</svg>';
  expect(figureImage(svg('<circle cx="1" cy="3" r="1"/>')).width).toBe(80);
  for (const child of ['<image href="https://example.com"/>', '<text onclick="bad()">a</text>', '<path fill="url(https://example.com)"/>']) {
    expect(() => figureImage(svg(child))).toThrow();
  }
});
