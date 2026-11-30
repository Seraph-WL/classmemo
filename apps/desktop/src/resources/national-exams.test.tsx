import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ExamArchive } from "./ExamArchive";
import { defaultSelection } from "./model";
import { nationalEntries } from "./national-exams";
import originalIndex from "./exam-index.json";
import files from "./community-exams.json";

const openExternal = vi.hoisted(() => vi.fn(async (_url: string) => undefined));
vi.mock("../api", () => ({ bridge: () => ({ openExternal }) }));
vi.mock("../app-context", () => ({ useApp: () => ({ toast: vi.fn() }) }));
afterEach(cleanup);

it("preserves each web source and keeps one row per linked exam file", () => {
  const mergedLinks = new Set(nationalEntries.flatMap((r) => Object.values(r.links)));
  for (const row of originalIndex)
    for (const url of Object.values(row.links)) expect(mergedLinks.has(url)).toBe(true);
  const linked = nationalEntries.filter((r) => r.community);
  expect(new Set(linked.map((r) => r.community!.url)).size).toBe(files.length);
  const aliasKeys = files.flatMap((f) => (f.also ?? []).map((name) => [f.year, f.subject, name].join("/")));
  expect(new Set(aliasKeys).size).toBe(aliasKeys.length);
  expect(nationalEntries).toHaveLength(files.length + originalIndex.length - aliasKeys.length);
  for (const { community } of linked) {
    expect(community!.url).toMatch(/^https:\/\/github\.com\/[\w-]+\/[\w-]+\/blob\/[0-9a-f]{40}\/.+\.(?:pdf|docx)$/i);
    expect(community!.rights).toBeTruthy();
  }
});

it("filters to concrete documents, distinguishes the two Zhejiang sessions and opens a pinned file", () => {
  render(<ExamArchive selection={{ ...defaultSelection, stage: "高中", subject: "物理" }}
    hasLocal={() => false} onRead={vi.fn()} onDataset={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("阅读方式"), { target: { value: "community" } });
  fireEvent.change(screen.getByLabelText("考试年份"), { target: { value: "2026" } });
  fireEvent.change(screen.getByLabelText("考试地区"), { target: { value: "浙江" } });
  expect(screen.getAllByRole("button", { name: "在来源页看试卷" })).toHaveLength(2);
  const row = screen.getByRole("heading", { name: /浙江卷（1月）/ }).closest(".resource-row")!;
  const note = row.querySelector("details")!;
  expect(note.open).toBe(false);
  fireEvent.click(within(row as HTMLElement).getByText("来源说明"));
  expect(note.open).toBe(true);
  expect(within(row as HTMLElement).getByText(/限非商业使用/)).toBeTruthy();
  fireEvent.click(within(row as HTMLElement).getByRole("button", { name: "在来源页看试卷" }));
  expect(decodeURIComponent(openExternal.mock.calls.at(-1)![0]!)).toMatch(/\/blob\/[a-f0-9]{40}\/普通高考\/2026\/2026浙江1月.pdf$/);
  fireEvent.change(screen.getByLabelText("阅读方式"), { target: { value: "local" } });
  expect(screen.queryByRole("button", { name: "在来源页看试卷" })).toBeNull();
});
