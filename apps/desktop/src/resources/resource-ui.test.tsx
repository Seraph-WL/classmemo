import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WORKBENCH_NAMESPACE } from "@classmemo/shared";
import datasets from "../../../../packages/shared/src/exam-datasets.json";
import { ResourceCatalog } from "./Catalog";
import { Library } from "./Library";
import { defaultSelection, libraryCollection, type Extension, type LibraryResource } from "./model";
import { OfficialReader } from "./OfficialReader";
import { paperSections } from "./paper-sources";
import { QuestionStudio } from "./QuestionStudio";
import { RangeLinks } from "./RangeLinks";
import { TextbookShelf } from "./TextbookShelf";
import { TaxonomyExplorer } from "./TaxonomyExplorer";

const api = vi.hoisted(() => ({
  request: vi.fn(), downloadOfficialPaper: vi.fn(), previewResourcePage: vi.fn(), pickFiles: vi.fn(), readExamDataset: vi.fn(), taxonomy: vi.fn(), openExternal: vi.fn(),
}));
const app = vi.hoisted(() => ({
  revision: 0, setDirty: vi.fn(), toast: vi.fn(), refresh: vi.fn(), confirm: vi.fn(),
}));
vi.mock("../app-context", () => ({ useApp: () => app }));
vi.mock("../api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api")>(),
  request: api.request,
  bridge: () => ({ ...api, previewResourcePage: api.previewResourcePage.getMockImplementation() ? api.previewResourcePage : undefined }),
}));
afterEach(cleanup);
beforeEach(() => {
  api.request.mockReset();
  api.previewResourcePage.mockReset();
  api.downloadOfficialPaper.mockReset();
  api.pickFiles.mockReset();
  api.readExamDataset.mockReset();
  api.taxonomy.mockReset();
  api.openExternal.mockReset();
});
const callbacks = { onSaved: vi.fn(), onSelect: vi.fn(), onRead: vi.fn(), onBooks: vi.fn(), onTopic: vi.fn() };
function libraryRow(type: "textbook" | "exam"): Extension<LibraryResource> {
  return {
    id: "fixture-row", kind: "workstation", revision: 3, updatedAt: "",
    data: {
      namespace: WORKBENCH_NAMESPACE, collection: libraryCollection, key: "fixture",
      value: {
        ...defaultSelection, type, title: "Unit 1 校本", source: "PEP 备课组",
        attachmentIds: ["body", "old-answer"], answerIds: ["old-answer"],
      },
    },
  };
}

it("limits junior-region options to sources for the chosen subject and keeps the national senior index", () => {
  const view = render(<ResourceCatalog selection={defaultSelection} library={[]} {...callbacks} />);
  const options = () => within(screen.getByLabelText("考试地区")).getAllByRole("option").map(item => item.textContent);
  expect(options()).toEqual(expect.arrayContaining(["全国各地区", "福建", "江西", "江苏", "北京", "四川"]));
  view.rerender(<ResourceCatalog selection={{ ...defaultSelection, subject: "地理" }} library={[]} {...callbacks} />);
  expect(options()).toEqual(["全国各地区", "福建"]);
  view.rerender(<ResourceCatalog selection={{ ...defaultSelection, stage: "高中" }} library={[]} {...callbacks} />);
  expect(options()).toContain("上海");
});

it("opens a specific community exam or individual question using the selected year and province", async () => {
  render(<ResourceCatalog selection={defaultSelection} library={[]} {...callbacks} />);
  const archive = within(document.querySelector(".exam-archive") as HTMLElement);
  const filter = (name: string, value: string) => fireEvent.change(archive.getByLabelText(name), { target: { value } });
  filter("阅读方式", "community");
  filter("考试地区", "四川");
  filter("考试年份", "2026");
  filter("查找试卷", "成都");
  expect(archive.getByText("社区整卷转录")).toBeTruthy();
  expect(archive.getByText("培玉初中数学 · 26 题")).toBeTruthy();
  fireEvent.click(archive.getByRole("button", { name: "在发布方阅读" }));
  await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith(expect.stringMatching(/\/junior\/exam-bank\/index\.html\?mock=paper-[0-9a-f]+$/)));
  filter("查找试卷", "");
  filter("考试地区", "广西");
  filter("考试年份", "2016");
  expect(archive.getByText("社区单题转录")).toBeTruthy();
  fireEvent.click(archive.getByRole("button", { name: "在发布方阅读" }));
  await waitFor(() => expect(api.openExternal).toHaveBeenCalledWith(expect.stringContaining("?q=bank-jieda-junior-2016-720-21")));
  filter("阅读方式", "local");
  expect(archive.getByText("当前条件下没有收录的试卷。")).toBeTruthy();
});

it("matches mixed-case terms in separate fields on both local search screens", () => {
  const library = [libraryRow("textbook")];
  const view = render(<Library selection={defaultSelection} library={library} {...callbacks} />);
  const words = { target: { value: "  pep   unIT  " } };
  fireEvent.change(screen.getByLabelText("搜索本地资料"), words);
  expect(screen.getByRole("heading", { name: "Unit 1 校本" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("搜索本地资料"), { target: { value: "不存在" } });
  expect(screen.queryByText("Unit 1 校本")).toBeNull();
  view.unmount();
  render(<TextbookShelf selection={defaultSelection} library={library} {...callbacks} />);
  fireEvent.change(screen.getByLabelText("查找教材"), words);
  expect(screen.getByText("Unit 1 校本")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("查找教材"), { target: { value: "不存在" } });
  expect(screen.queryByText("Unit 1 校本")).toBeNull();
});

it("repairs old and newly picked attachments, validates the body and saves just the desired links", async () => {
  api.request.mockImplementation(async (method) => method === "attachments.list"
    ? [{ id: "body", name: "试卷.pdf" }, { id: "old-answer", name: "旧答案.pdf" }] : { id: "fixture-row" });
  api.pickFiles.mockResolvedValue([{ id: "new", name: "新答案.pdf" }, { id: "wrong", name: "误选.pdf" }]);
  render(<Library selection={defaultSelection} library={[libraryRow("exam")]} {...callbacks} />);
  fireEvent.click(screen.getByRole("button", { name: "编辑资料" }));
  const dialog = within(screen.getByRole("dialog"));
  const fileActions = async (name: string) => within((await dialog.findByText(name)).parentElement!);
  fireEvent.click((await fileActions("旧答案.pdf")).getByText("移除原件"));
  fireEvent.click((await fileActions("试卷.pdf")).getByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "保存资料" }));
  await dialog.findByText("请至少选择一份正文原件。");
  expect(api.request.mock.calls.some(([method]) => method === "entity.put")).toBe(false);
  fireEvent.click((await fileActions("试卷.pdf")).getByRole("checkbox"));
  fireEvent.click(dialog.getByRole("button", { name: "添加独立答案原件" }));
  fireEvent.click((await fileActions("误选.pdf")).getByText("移除原件"));
  expect((await fileActions("新答案.pdf")).getByRole("checkbox")).toHaveProperty("checked", true);
  fireEvent.click(dialog.getByRole("button", { name: "保存资料" }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith("entity.put", expect.objectContaining({
    expectedRevision: 3, data: expect.objectContaining({
      attachmentIds: ["body", "new"], value: expect.objectContaining({ attachmentIds: ["body", "new"], answerIds: ["new"] }),
    }),
  })));
  expect(api.request.mock.calls.every(([method]) => ["entity.put", "attachments.list"].includes(method))).toBe(true);
});

it("keeps the pre-download year selection through reading and clears its effect on practice packs", async () => {
  const selection = { ...defaultSelection, stage: "高中" as const, subject: "语文" };
  const set = datasets.find(item => item.subject === "语文" && Object.keys(item.years).length > 1)!;
  const years = Object.keys(set.years);
  const examples = Array.from({ length: Math.max(...set.indices) + 1 }, (_, index) => ({
    year: index === set.indices[0] ? years[0] : years[1], category: "测试卷", question: "整理材料" + index, answer: ["解释"],
  }));
  api.readExamDataset.mockResolvedValue(JSON.stringify({ example: examples }));
  const view = render(<QuestionStudio selection={selection} library={[]} download={vi.fn()} {...callbacks} />);
  fireEvent.change(screen.getByLabelText("题集"), { target: { value: set.id } });
  fireEvent.change(screen.getByLabelText("真题年份"), { target: { value: years[0] } });
  expect(api.readExamDataset).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "读取真题与答案" }));
  await screen.findByLabelText("在本题集内搜索");
  expect(screen.getByLabelText("真题年份")).toHaveProperty("value", years[0]);
  expect(screen.getAllByRole("button", { name: "选入题篮" })).toHaveLength(1);
  view.rerender(<QuestionStudio selection={defaultSelection} library={[]} download={vi.fn()} {...callbacks} />);
  expect(screen.queryByLabelText("真题年份")).toBeNull();
  expect(screen.getAllByRole("button", { name: "选入题篮" }).length).toBeGreaterThan(0);
});

it.each(["lesson", "question"])("protects the subject of an existing %s", async kind => {
  const data = { title: "英语记录", subject: "英语" };
  const row = { id: "target", kind, revision: 4, data };
  api.request.mockImplementation(async method => method === "entity.list" ? { items: [row], total: 1 } : row);
  const view = render(<RangeLinks selection={defaultSelection} onSelect={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("关联对象"), { target: { value: kind } });
  fireEvent.click(await screen.findByRole("radio", { name: "英语记录" }));
  const blocked = await screen.findByRole("button", { name: "写入当前数学范围" });
  expect(blocked).toHaveProperty("disabled", true);
  expect(screen.getByText(/所选记录属于英语/)).toBeTruthy();
  fireEvent.click(blocked);
  expect(api.request.mock.calls.some(([method]) => method === "entity.put")).toBe(false);
  view.rerender(<RangeLinks selection={{ ...defaultSelection, subject: "英语" }} onSelect={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "写入当前英语范围" }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith("entity.put", expect.objectContaining({
    id: row.id, kind, expectedRevision: 4, data: expect.objectContaining({ subject: "英语", teachingRange: expect.objectContaining({ subject: "英语" }) }),
  })));
});

it("adds a second exam subject without replacing an existing range", async () => {
  const english = { ...defaultSelection, subject: "英语" };
  const row = { id: "target", kind: "assessment", revision: 2, data: { title: "期末", teachingRanges: [english] } };
  api.request.mockImplementation(async method => method === "entity.list" ? { items: [row], total: 1 } : row);
  render(<RangeLinks selection={defaultSelection} onSelect={vi.fn()} initialAssessmentId={row.id} />);
  fireEvent.click(await screen.findByRole("button", { name: "写入当前数学范围" }));
  await waitFor(() => expect(api.request).toHaveBeenCalledWith("entity.put", expect.objectContaining({
    data: expect.objectContaining({ teachingRanges: [english, expect.objectContaining({ subject: "数学" })] }),
  })));
});

it("shows a readable bridge error for both question and answer pages", async () => {
  render(<OfficialReader id="pdf" section={paperSections[0]} capacity={5} onClose={vi.fn()} onPick={vi.fn()} />);
  await screen.findByText("PDF 阅读服务不可用。");
  const details = screen.getByText("查看本卷官方参考答案").closest("details")!;
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await waitFor(() => expect(screen.getAllByText("PDF 阅读服务不可用。")).toHaveLength(2));
});

it("names the download by subject and automatically reads a previously installed collection", async () => {
  const status = { version: "v2026.11.27", commit: "index", installed: false };
  const local = { ...status, installed: true, topics: [], questions: [] };
  api.taxonomy.mockImplementation(async (_key, action) => action === "status" ? status : local);
  const props = { subject: "math" as const, selection: defaultSelection, basket: [], choose: vi.fn(), onTopic: vi.fn() };
  const view = render(<TaxonomyExplorer {...props} />);
  fireEvent.click(await screen.findByRole("button", { name: "下载数学知识点与题目" }));
  await screen.findByText(/数学共 0 个知识点/);
  expect(screen.getByRole("checkbox", { name: "查看数学全部学段" })).toBeTruthy();
  view.unmount();
  api.taxonomy.mockClear().mockImplementation(async (_key, action) => action === "status" ? { ...status, installed: true } : local);
  render(<TaxonomyExplorer {...props} />);
  await screen.findByText(/已存本机/);
  expect(api.taxonomy.mock.calls).toEqual([["math", "status"], ["math", "load"]]);
  expect(screen.queryByRole("button", { name: /下载/ })).toBeNull();
});

it("keeps a single catalogue heading and offers regional collections inside the filters", () => {
  render(<TextbookShelf selection={defaultSelection} library={[]} {...callbacks} />);
  expect(screen.getByRole("heading", { name: "教材目录" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "内地教材" })).toBeNull();
  fireEvent.click(screen.getByText("筛选教材"));
  const region = screen.getByLabelText("教材地区");
  expect(region).toHaveProperty("value", "内地");
  fireEvent.change(region, { target: { value: "香港" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "跨学段学科查找" }));
  expect(screen.getByRole("heading", { name: "教材目录" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "国家中小学智慧教育平台" })).toBeNull();
  expect(screen.getAllByText(/香港教育局|学斯教育/).length).toBeGreaterThan(0);
});

it("keeps update checks and attributed, versioned links accessible before downloading", async () => {
  const status = { version: "v2026.11.27", commit: "pinned", installed: false };
  api.taxonomy.mockImplementation(async (_key, action) =>
    action === "check" ? { ...status, available: "v2026.11.28" } : status);
  render(<TaxonomyExplorer subject="physics" selection={defaultSelection} basket={[]} choose={vi.fn()} onTopic={vi.fn()} />);
  await screen.findByRole("button", { name: "下载物理知识点与题目" });
  fireEvent.click(screen.getByRole("button", { name: "检查数据更新" }));
  await screen.findByRole("button", { name: "使用 v2026.11.28" });
  expect(screen.getByRole("link", { name: "题源 · xiaoyang111222" }).getAttribute("href")).toMatch(/blob\/pinned\/data\/questions\/physics\.json$/);
  expect(screen.getByRole("link", { name: /署名非商业许可/ }).getAttribute("href")).toBe("https://creativecommons.org/licenses/by-nc/4.0/");
});

it("uses the teacher's knowledge points for supplementary practice and lets them choose another topic", async () => {
  const status = { installed: true, commit: "pinned", version: "v2026.11.27" };
  const base = { stage: "初中", grade: "七年级", chapter: "有理数", domain: "数与代数",
    volume: "上册", description: "说明", mastery: [], standards: [], prerequisites: [] };
  const topics = ["绝对值", "相反数"].map((name, i) => ({ ...base, id: "t" + i, name }));
  const questions = topics.map(t => ({ id: t.id + "_q1", topicId: t.id, stem: t.name + "练习",
    figures: [], type: "fill", difficulty: "easy", answer: "1", explanation: "解析" }));
  api.taxonomy.mockImplementation(async (_key, action) => action === "status" ? status : { ...status, topics, questions });
  const props = { subject: "math" as const, basket: [], choose: vi.fn(), onTopic: vi.fn() };
  const view = render(<TaxonomyExplorer {...props} selection={defaultSelection} />);
  const picker = await screen.findByLabelText("知识图谱知识点");
  expect(picker).toHaveProperty("value", "");
  expect(screen.queryByRole("button", { name: "选入题篮" })).toBeNull();
  view.rerender(<TaxonomyExplorer {...props} selection={{ ...defaultSelection, knowledgePoints: ["相反数"] }} />);
  expect(picker).toHaveProperty("value", "t1");
  expect(screen.getByText("备课知识点 · 相反数")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "选入题篮" }));
  expect(props.choose).toHaveBeenCalledWith(expect.objectContaining({
    data: expect.objectContaining({ stem: "相反数练习", source: expect.stringContaining("AI 诊断练习") }),
  }));
  fireEvent.change(picker, { target: { value: "t0" } });
  expect(screen.getByRole("heading", { name: "绝对值练习" })).toBeTruthy();
  expect(screen.queryByText("备课知识点 · 相反数")).toBeNull();
});

it("finds older PDFs by subject, year, region and title and keeps the practice basket when exploring related knowledge", async () => {
  api.taxonomy.mockResolvedValue({installed:false, version:"v2026.11.27"});
  const selection = {...defaultSelection, stage:"高中" as const, subject:"数学"};
  render(<ResourceCatalog selection={selection} library={[]} {...callbacks}/>);
  const archive = within(screen.getByRole("heading", {name:"历年高考目录"}).closest(".panel")! as HTMLElement);
  expect(archive.getByRole("navigation",{name:"历年试卷分页"})).toBeTruthy();
  fireEvent.change(archive.getByLabelText("阅读方式"),{target:{value:"local"}});
  fireEvent.change(archive.getByLabelText("考试年份"),{target:{value:"2023"}});
  fireEvent.change(archive.getByLabelText("考试地区"),{target:{value:"广东"}});
  fireEvent.change(archive.getByLabelText("查找试卷"),{target:{value:"新高考一卷"}});
  expect(archive.getByRole("button",{name:"下载并阅读"})).toBeTruthy();
  expect(archive.queryByText("真题研究转录")).toBeNull();
  fireEvent.change(archive.getByLabelText("查找试卷"),{target:{value:"不存在的卷名"}});
  expect(archive.getByText("当前条件下没有收录的试卷。")).toBeTruthy();
  fireEvent.click(archive.getByRole("button",{name:"清除筛选"}));
  fireEvent.click(screen.getAllByRole("button",{name:"选入题篮"})[0]);
  fireEvent.click(archive.getByRole("button",{name:"按本学科知识点找练习"}));
  await screen.findByRole("heading",{name:"数学知识点与诊断练习"});
  expect(screen.getByText("已选 1 题")).toBeTruthy();
});

it("opens a combined paper after the question PDF arrives and leaves independent answers for later", async () => {
  const row = libraryRow("exam");
  api.previewResourcePage.mockResolvedValue({ image: "paper.jpg" });
  api.request.mockImplementation(async (method, params) => method === "entity.get" ? null : { ...row, data: params.data });
  let finish!: (file: { id: string }) => void;
  api.downloadOfficialPaper.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<ResourceCatalog selection={{ ...defaultSelection, subject: "历史" }} library={[]} {...callbacks} />);
  const archive = within(document.querySelector(".exam-archive") as HTMLElement);
  fireEvent.change(archive.getByLabelText("考试地区"), { target: { value: "江西" } });
  fireEvent.change(archive.getByLabelText("阅读方式"), { target: { value: "local" } });
  fireEvent.click(archive.getByRole("button", { name: "下载并阅读" }));
  await waitFor(() => expect(api.downloadOfficialPaper).toHaveBeenCalledWith("jx-2025-civics-history"));
  expect(archive.getByRole("button", { name: "正在获取试卷…" }).getAttribute("aria-busy")).toBe("true");
  finish({ id: "body" });
  await screen.findByAltText("试题原页");
  expect(api.downloadOfficialPaper).toHaveBeenCalledTimes(1);
  expect(api.request).toHaveBeenCalledWith("entity.put", expect.objectContaining({ data: expect.objectContaining({
    value: expect.objectContaining({ attachmentIds: ["body"], answerIds: [] }),
  }) }));
});
