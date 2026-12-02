import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { OfficialReader } from "./OfficialReader";
import { paperSections } from "./paper-sources";

const { preview, download, request } = vi.hoisted(() => ({
  request: vi.fn(async (method: string) => method === "entity.get"
    ? { revision: 1, data: { value: { attachmentIds: ["body"], answerIds: [] } } } : {}),
  preview: vi.fn(async () => ({ image: "fixture.jpg" })),
  download: vi.fn(async (key: string) => ({ id: "local-" + key })),
}));
vi.mock("../api", async (original) => ({
  ...await original<typeof import("../api")>(),
  request,
  bridge: () => ({ previewResourcePage: preview, downloadOfficialPaper: download }),
}));
vi.mock("../app-context", () => ({ useApp: () => ({ revision: 0, toast: vi.fn() }) }));
afterEach(cleanup);

it.each([
  { subject: "道德与法治", first: 1, last: 5, answer: "civics" },
  { subject: "历史", first: 6, last: 10, answer: "history" },
])("reads the $subject pages and matching separate official answer in the Jiangxi combined paper", async ({ subject, first, last, answer }) => {
  const source = "jx-2025-civics-history";
  const section = paperSections.find((s) => s.source === source && s.subject === subject)!;
  render(<OfficialReader id="body" section={section} capacity={1} onClose={vi.fn()} onPick={vi.fn()} />);
  await screen.findByAltText("试题原页");
  expect(preview).toHaveBeenCalledWith("body", first);
  const pager = within(screen.getByRole("navigation", {name:"试题页"}));
  for (let n = first; n <= last; n++) expect(pager.getByRole("button", {name:"第 " + n + " 页"})).toBeTruthy();
  fireEvent.click(pager.getByRole("button", {name:"第 " + last + " 页"}));
  await screen.findByAltText("试题原页");
  expect(preview).toHaveBeenCalledWith("body", last);
  expect(download).not.toHaveBeenCalled();
  const details = screen.getByText("查看本卷官方参考答案").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await screen.findByAltText("官方参考答案页");
  const key = source + "-answer-" + answer;
  expect(download).toHaveBeenCalledWith(key);
  expect(preview).toHaveBeenCalledWith("local-" + key, 1);
  fireEvent.click(within(screen.getByRole("navigation", {name:"答案页"})).getByRole("button", {name:"第 2 页"}));
  await screen.findByAltText("官方参考答案页");
  expect(preview).toHaveBeenCalledWith("local-" + key, 2);
  expect(download).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("entity.put", expect.objectContaining({ data: expect.objectContaining({ attachmentIds: ["body", "local-" + key] }) }));
});

it("keeps the trial paper readable after an answer download fails and retries only the correct answer", async () => {
  const section = paperSections.find(s => s.source === "jx-2025-civics-history" && s.subject === "历史")!;
  download.mockRejectedValueOnce(Error("来源暂时离线"));
  render(<OfficialReader id="body" section={section} capacity={1} onClose={vi.fn()} onPick={vi.fn()} />);
  await screen.findByAltText("试题原页");
  const details = screen.getByText("查看本卷官方参考答案").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await screen.findByText("来源暂时离线");
  expect(screen.getByAltText("试题原页")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", {name: "重试"}));
  await screen.findByAltText("官方参考答案页");
  expect(download.mock.calls.map(([key]) => key)).toEqual([section.answerFileId, section.answerFileId]);
});
