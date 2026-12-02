// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type {
  AppEvent,
  DesktopBridge,
  Entity,
  ProviderProfile,
  SyncConfig,
  Task,
} from "@classmemo/shared";
import App from "../App";
import { AppProvider, useApp } from "../app-context";
import { DocumentFiles } from "../resources/Library";
import { defaultSelection, storeResource } from "../resources/model";

class WorkspaceFixture {
  entities: Entity[] = [];
  sequence = 0;
  organizeAvailable = false;
  listeners = new Set<(event: AppEvent) => void>();
  audioStopWarning?: string;
  audioState: { state: string; recordId?: string; error?: string } = {
    state: "idle",
  };
  providers: ProviderProfile[] = [];
  tasks: Task[] = [];
  syncConfig: SyncConfig = {
    enabled: false,
    backend: "webdav",
    endpoint: "",
    password: "preserved-password",
    passphrase: "preserved-passphrase",
    accessKeyId: "preserved-access-id",
  };
  emit(event: AppEvent) {
    this.listeners.forEach((listener) => listener(event));
  }
  bridge: DesktopBridge = {
    platform: "test",
    subscribe: (listener) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    },
    pickFiles: async () => [],
    attachmentUrl: (id) => `classmemo://attachment/${id}`,
    openExternal: async () => {},
    exportPaper: async () => ({ cancelled: false, path: "/tmp/paper.pdf" }),
    importImage: async (_dataUrl, name) => ({ id: "test-image", name: name || "image.png", mimeType: "image/png", size: 1, sha256: "test-image", createdAt: new Date().toISOString() }),
    readAttachmentDataUrl: async () => "data:image/png;base64,aGVsbG8=",
    printDocument: async () => ({ cancelled: false, path: "/tmp/workbench.pdf" }),
    request: async <T,>(
      method: string,
      params: Record<string, unknown> = {},
    ): Promise<T> => {
      let result: unknown;
      if (method === "workspace.summary") {
        const counts = Object.fromEntries(
          [
            "class",
            "student",
            "record",
            "question",
            "paper",
            "lesson",
            "assessment",
          ].map((kind) => [
            kind,
            this.entities.filter((e) => e.kind === kind).length,
          ]),
        );
        result = {
          counts,
          pendingRecords: 0,
          openTodos: this.entities.filter(
            (e) => e.kind === "todo" && !e.data.done,
          ).length,
        };
      } else if (method === "entity.list") {
        const list = this.entities.filter(
          (e) =>
            (!e.deletedAt || params.includeDeleted) &&
            (!params.kind || e.kind === params.kind) &&
            (!params.classId ||
              e.data.classId === params.classId ||
              (e.data.classIds as string[] | undefined)?.includes(
                params.classId as string,
              )) &&
            (!params.studentId || e.data.studentId === params.studentId) &&
            (!params.query ||
              JSON.stringify(e.data).includes(String(params.query))) &&
            Object.entries(
              (params.filters || {}) as Record<string, unknown>,
            ).every(
              ([key, value]) =>
                value === undefined ||
                (key === "lessonPlansOnly" ? (e.data.upstream as { collection?: string } | undefined)?.collection !== "changes" : key === "deleted"
                  ? !!e.deletedAt === value
                  : key === "dateFrom"
                    ? String(e.data.date) >= String(value)
                    : key === "dateTo"
                      ? String(e.data.date) <= String(value)
                      : e.data[key] === value),
            ),
        );
        const offset = Number(params.offset || 0);
        result = {
          items: list.slice(offset, offset + Number(params.limit || 50)),
          total: list.length,
        };
      } else if (method === "entity.get")
        result = this.entities.find((e) => e.id === params.id) || null;
      else if (method === "entity.put") {
        const old = this.entities.find((e) => e.id === params.id);
        const item: Entity = {
          id: String(params.id || `entity-${++this.sequence}`),
          kind: params.kind as Entity["kind"],
          data: params.data as Entity["data"],
          revision: (old?.revision || 0) + 1,
          updatedAt: new Date().toISOString(),
        };
        this.entities = this.entities
          .filter((e) => e.id !== item.id)
          .concat(item);
        result = item;
      } else if (method === "entity.batch") {
        result = {
          results: await Promise.all(
            (
              params.operations as {
                method: string;
                params: Record<string, unknown>;
              }[]
            ).map((op) => this.bridge.request(op.method as never, op.params)),
          ),
        };
      } else if (method === "records.organize") {
        if (!this.organizeAvailable)
          throw new Error("尚未配置文本模型，请先在模型设置中添加。");
        result = {
          recordId: params.recordId,
          observations: [
            {
              candidateName: "林晓",
              summary: "课堂主动分享解题思路",
              tags: ["课堂参与", "原有标签"],
              todos: ["下周关注表达进步"],
            },
          ],
          summary: "课堂观察",
        };
      } else if (method === "records.confirm") {
        const record = this.entities.find((e) => e.id === params.recordId)!;
        const observations = params.observations as {
          studentId?: string;
          candidateName?: string;
          summary: string;
          todos?: string[];
        }[];
        const events = await Promise.all(
          observations.map((o) =>
            this.bridge.request<Entity>("entity.put", {
              kind: "event",
              data: { ...o, recordId: record.id, classId: record.data.classId },
            }),
          ),
        );
        const todos = await Promise.all(
          observations.flatMap((o) =>
            (o.todos || []).map((content) =>
              this.bridge.request<Entity>("entity.put", {
                kind: "todo",
                data: {
                  content,
                  studentId: o.studentId,
                  classId: record.data.classId,
                  done: false,
                },
              }),
            ),
          ),
        );
        const saved = await this.bridge.request<Entity>("entity.put", {
          kind: "record",
          id: record.id,
          data: Object.fromEntries(Object.entries({ ...record.data, status: "confirmed" }).filter(([key]) => key !== "observationDraft")),
        });
        result = { events, todos, record: saved };
      } else if (method === "sync.status")
        result = {
          enabled: this.syncConfig.enabled,
          status: "idle",
          deviceId: "test-device",
          pending: 0,
          conflicts: 0,
          config: {
            ...this.syncConfig,
            password: undefined,
            passphrase: undefined,
            secretAccessKey: undefined,
            accessKeyId: undefined,
          },
        };
      else if (method === "sync.configure") {
        this.syncConfig = {
          ...this.syncConfig,
          ...(params.config as SyncConfig),
        };
        result = await this.bridge.request("sync.status");
      } else if (method === "audio.stop") {
        this.audioState = { state: "idle" };
        result = { state: "stopped", recordId: "interrupted-record", warning: this.audioStopWarning };
      } else if (method === "providers.list") result = this.providers;
      else if (method === "tasks.list") result = this.tasks;
      else if (method === "audio.status") result = this.audioState;
      else if (["models.catalog", "sync.conflicts"].includes(method))
        result = [];
      else throw new Error(`Fixture does not implement ${method}`);
      return result as T;
    },
  };
}

let fixture: WorkspaceFixture;
beforeEach(() => {
  fixture = new WorkspaceFixture();
  window.classmemo = fixture.bridge;
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const nav = (name: string) =>
  within(screen.getByRole("navigation", { name: "主导航" })).getByRole(
    "button",
    { name },
  );

describe("teacher workbench workflows", () => {
  it("keeps the open textbook page mounted when workspace data refreshes", async () => {
    const row = await storeResource({
      ...defaultSelection, type: "textbook", title: "课堂讲义", source: "教师导入",
      attachmentIds: ["local-pdf"], answerIds: [], questionIds: [],
    });
    const attachment = { id: "local-pdf", name: "讲义.pdf", mimeType: "application/pdf" };
    const files = vi.fn().mockResolvedValue([attachment]);
    const baseRequest = fixture.bridge.request;
    vi.spyOn(fixture.bridge, "request").mockImplementation((method, params) =>
      method === "attachments.list" ? files() : baseRequest(method, params),
    );
    const preview = vi.fn(async (_id: string, page: number) => ({
      page, total: 3, image: "data:image/png;base64,AA==",
    }));
    fixture.bridge.previewResourcePage = preview;
    function Reader() {
      const { refresh } = useApp();
      return <><button onClick={refresh}>刷新工作台</button><DocumentFiles row={row} onClose={() => {}} /></>;
    }
    render(<AppProvider><Reader /></AppProvider>);
    await screen.findByAltText("原件第 1 页");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "下一页" }));
    const image = await screen.findByAltText("原件第 2 页");
    let finishRefresh!: () => void;
    files.mockReturnValueOnce(new Promise<typeof attachment[]>(resolve => {
      finishRefresh = () => resolve([attachment]);
    }));
    await user.click(screen.getByRole("button", { name: "刷新工作台" }));
    expect(screen.getByAltText("原件第 2 页")).toBe(image);
    await act(async () => finishRefresh());
    expect(screen.getByAltText("原件第 2 页")).toBe(image);
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("creates a class and a student linked to that class", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("班级与学生"));
    await user.click(await screen.findByRole("button", { name: "新建班级" }));
    const classDialog = screen.getByRole("dialog", { name: "新建班级" });
    await user.type(
      within(classDialog).getByLabelText("班级名称"),
      "七年级三班",
    );
    await user.click(
      within(classDialog).getByRole("button", { name: "保存班级" }),
    );
    await screen.findByRole("heading", { name: "七年级三班" });
    await user.click(screen.getByRole("button", { name: "添加学生" }));
    const studentDialog = screen.getByRole("dialog", { name: "添加学生" });
    await user.type(within(studentDialog).getByLabelText("学生姓名"), "林晓");
    await user.type(within(studentDialog).getByLabelText("学号"), "07");
    await user.click(
      within(studentDialog).getByRole("button", { name: "保存学生" }),
    );
    await waitFor(() =>
      expect(
        fixture.entities.find((e) => e.kind === "student")?.data.classIds,
      ).toEqual([fixture.entities.find((e) => e.kind === "class")?.id]),
    );
    expect(await screen.findByRole("button", { name: "林晓" })).toBeTruthy();
  });

  it("preserves the original text when an unconfigured model cannot organize it", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(
      await screen.findByRole("button", { name: "新建文字记录" }),
    );
    const dialog = screen.getByRole("dialog", { name: "新建文字记录" });
    await user.type(
      within(dialog).getByLabelText("记录内容"),
      "林晓今天主动分享了第二种解法。",
    );
    await user.click(within(dialog).getByRole("button", { name: "保存记录" }));
    await waitFor(() =>
      expect(
        fixture.entities.find((e) => e.kind === "record")?.data.text,
      ).toContain("第二种解法"),
    );
    await user.click(
      await screen.findByRole("button", { name: "打开记录：课堂记录" }),
    );
    await user.click(screen.getByRole("button", { name: "AI 整理" }));
    expect(await screen.findByText(/尚未配置文本模型/)).toBeTruthy();
    expect(
      fixture.entities.find((e) => e.kind === "record")?.data.status,
    ).not.toBe("confirmed");
    expect(screen.getByLabelText("记录内容")).toHaveProperty(
      "value",
      "林晓今天主动分享了第二种解法。",
    );
  });

  it("can associate a record with a class beyond the first SQLite page", async () => {
    fixture.entities = Array.from({length: 505}, (_, i) => ({
      id: "class-" + i, kind:"class", data:{name:"验收班" + i}, revision:1, updatedAt:"2026-11-29T00:00:00Z",
    }));
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(await screen.findByRole("button", {name:"新建文字记录"}));
    const select = screen.getByLabelText("关联班级");
    expect(within(select).getByRole("option", {name:"验收班504"})).toBeTruthy();
    await user.selectOptions(select, "class-504");
    await user.type(screen.getByLabelText("记录内容"), "已关联期末班级");
    await user.click(screen.getByRole("button",{ name:"保存记录" }));
    await waitFor(() => expect(fixture.entities.find(item => item.kind === "record")?.data.classId).toBe("class-504"));
  });
  it("keeps shared students and excludes the previous class when reassigning observation drafts", async () => {
    const save = (id: string, kind: Entity["kind"], data: Record<string, unknown>) => fixture.bridge.request("entity.put", { id, kind, data });
    await save("a", "class", { name: "原班" }); await save("b", "class", { name: "新班" });
    await save("s1", "student", { name: "原班同学", classIds: ["a"] }); await save("s2", "student", { name: "兼课同学", classIds: ["a","b"] });
    await save("r", "record", { title: "集体观察", text: "共同发言", classId: "a", studentIds: ["s1","s2"], source: "text", status: "draft",
      observationDraft: { observations: [{ studentId:"s1", summary:"主动发言" }, { studentId:"s2", summary:"补充" }] } });
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(await screen.findByRole("button", { name: "打开记录：集体观察" }));
    await user.selectOptions(screen.getByLabelText("关联班级"), "b");
    await user.click(screen.getByRole("button", { name: "保存记录" }));
    await waitFor(() => expect(fixture.entities.find(e => e.id === "r")?.data).toMatchObject({
      classId: "b", studentIds: ["s2"], observationDraft:{ observations: [{ summary:"主动发言" }, { studentId:"s2", summary:"补充" }] },
    }));
    const saved = fixture.entities.find(e => e.id === "r")?.data as unknown as { observationDraft:{ observations: {studentId?:string}[] } };
    expect(saved.observationDraft.observations[0].studentId).toBeUndefined();
  });
  it("retries partial audio in the same record after saving teacher edits", async () => {
    const record = await fixture.bridge.request<Entity>("entity.put", {
      kind: "record", data: { title: "部分录音", text: "已转写部分", transcript: "已转写部分", source: "import", status: "pending", attachmentId: "audio-original" },
    });
    const baseRequest = fixture.bridge.request;
    const requests = vi.spyOn(fixture.bridge, "request").mockImplementation(async (method, params) => {
      if (method === "attachments.list") return [];
      if (method === "audio.import") return { id: "retry", kind: "audio.transcribe", status: "queued", result: { recordId: record.id } };
      return baseRequest(method, params);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(await screen.findByRole("button", { name: "打开记录：部分录音" }));
    await user.type(screen.getByLabelText("记录内容"), "，教师已校正");
    await user.click(screen.getByRole("button", { name: "重新转写原始音频" }));
    await waitFor(() => expect(requests).toHaveBeenCalledWith("audio.import", expect.objectContaining({ recordId: record.id, attachmentId: "audio-original" })));
    expect(fixture.entities.filter(item => item.kind === "record")).toHaveLength(1);
    expect(fixture.entities.find(item => item.id === record.id)?.data.text).toBe("已转写部分，教师已校正");
  });

  it("shows and retains migration warnings after importing legacy data", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "今日工作台" });
    await act(async () => fixture.emit({ type: "legacy.imported", result: { imported: 4, skipped: 2, preservedCandidates: 1, backupPath: "/safe/legacy-backup.sqlite", warnings: ["旧记录 7 的音频已不存在，原文已保留"] } }));
    const summary = await screen.findByRole("dialog", { name: "旧版数据导入结果" });
    expect(within(summary).getByText("旧记录 7 的音频已不存在，原文已保留")).toBeTruthy();
    expect(within(summary).getByText("/safe/legacy-backup.sqlite")).toBeTruthy();
    await user.click(within(summary).getByRole("button", { name: "我已查看" }));
    await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(screen.getByRole("tab", { name: "数据与备份" }));
    expect(await screen.findByText("旧记录 7 的音频已不存在，原文已保留")).toBeTruthy();
    expect(localStorage.getItem("classmemo.lastLegacyImport")).toContain("legacy-backup.sqlite");
  });

  it("lets the teacher edit AI observations before confirming evidence and followups", async () => {
    fixture.organizeAvailable = true;
    const record = await fixture.bridge.request<Entity>("entity.put", {
      kind: "record",
      data: {
        text: "林晓分享思路",
        source: "text",
        status: "draft",
        title: "观察记录",
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(
      await screen.findByRole("button", { name: "打开记录：观察记录" }),
    );
    await user.click(screen.getByRole("button", { name: "AI 整理" }));
    const summary = await screen.findByLabelText("观察内容 1");
    const topics = within(screen.getByRole("group", { name: "观察标签 1" }));
    expect(topics.getByRole("button", { name: "课堂参与" }).getAttribute("aria-pressed")).toBe("true");
    await user.click(topics.getByRole("button", { name: "课堂参与" }));
    await user.click(topics.getByRole("button", { name: "知识掌握" }));
    expect((topics.getByLabelText("补充标签 1") as HTMLInputElement).value).toBe("原有标签");
    await user.clear(summary);
    await user.type(summary, "主动说明解题过程，表达更有条理");
    await user.click(screen.getByRole("button", { name: "AI 整理" }));
    const replace = await screen.findByRole("dialog", { name: "重新整理观察草稿？" });
    await user.click(within(replace).getByRole("button", { name: "继续编辑" }));
    await user.click(screen.getByRole("button", { name: "保存记录" }));
    await waitFor(() => expect(screen.queryByLabelText("观察内容 1")).toBeNull());
    expect(fixture.entities.filter(item => item.kind === "event" || item.kind === "todo")).toHaveLength(0);
    await user.click(await screen.findByRole("button", { name: "打开记录：观察记录" }));
    expect(await screen.findByLabelText("观察内容 1")).toHaveProperty("value", "主动说明解题过程，表达更有条理");
    await user.click(screen.getByRole("button", { name: "确认归档" }));
    await waitFor(() =>
      expect(
        fixture.entities.find((e) => e.id === record.id)?.data.status,
      ).toBe("confirmed"),
    );
    expect(fixture.entities.find((e) => e.kind === "event")?.data.summary).toBe(
      "主动说明解题过程，表达更有条理",
    );
    expect(fixture.entities.find(e => e.kind === "event")?.data.tags).toEqual(["原有标签", "知识掌握"]);
    const archived = within(await screen.findByRole("region", { name: "已归档观察" }));
    expect(archived.getByText("原有标签")).toBeTruthy();
    expect(archived.getByText("知识掌握")).toBeTruthy();
    expect(fixture.entities.find((e) => e.kind === "todo")?.data.content).toBe(
      "下周关注表达进步",
    );
  });

  it("saves a reviewed question then creates a paper with a snapshot and points", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("习题库"));
    await user.click(await screen.findByRole("button", { name: "手动录题" }));
    const dialog = screen.getByRole("dialog", { name: "手动录题" });
    await user.type(within(dialog).getByLabelText("题干"), "计算：12 × 8 = ?");
    await user.type(within(dialog).getByLabelText("参考答案"), "96");
    await user.type(within(dialog).getByLabelText("知识点"), "乘法、口算");
    await user.click(within(dialog).getByRole("button", { name: "保存题目" }));
    await waitFor(() =>
      expect(
        fixture.entities.filter((e) => e.kind === "question"),
      ).toHaveLength(1),
    );
    expect(
      fixture.entities.find((e) => e.kind === "question")?.data.knowledgePoints,
    ).toEqual(["乘法", "口算"]);
    await user.click(nav("试卷工坊"));
    await user.click(await screen.findByRole("button", { name: "新建试卷" }));
    const paper = screen.getByRole("dialog", { name: "新建试卷" });
    await user.type(within(paper).getByLabelText("试卷名称"), "第二单元练习");
    await user.click(within(paper).getByRole("button", { name: "添加题目" }));
    await user.click(
      await screen.findByRole("button", { name: "选入题目：计算：12 × 8 = ?" }),
    );
    await user.click(screen.getByRole("button", { name: "完成选题" }));
    await user.click(within(paper).getByRole("button", { name: "保存试卷" }));
    await waitFor(() =>
      expect(fixture.entities.filter((e) => e.kind === "paper")).toHaveLength(
        1,
      ),
    );
    expect(
      (
        fixture.entities.find((e) => e.kind === "paper")?.data.items as {
          questionId: string;
          points: number;
          question: { answer: string };
        }[]
      )[0],
    ).toMatchObject({ points: 5, question: { answer: "96" } });
  });

  it("retries only failed photo sources and retains unprocessed originals when saving a partial review", async () => {
    const inbox = await fixture.bridge.request<Entity>("entity.put", { kind: "question", data: { stem: "待识别", type: "short", answer: "", subject: "数学", reviewed: false, source: "photo-inbox", attachmentIds: ["first", "second", "third"] } });
    const files = ["first", "second", "third"].map(id => ({ id, name: id + ".png", mimeType: "image/png", size: 2, sha256: "fixture", createdAt: "" }));
    const base = fixture.bridge.request;
    const ids: string[] = [];
    vi.spyOn(fixture.bridge, "request").mockImplementation(async (method, params) => {
      if (method === "attachments.list") return files.filter(file => (params?.ids as string[])?.includes(file.id));
      if (method === "questions.recognize") {
        const id = String(params?.attachmentId);
        ids.push(id);
        if (id === "third" || (id === "second" && ids.filter(key => key === id).length === 1)) throw Error("识别暂时不可用");
        return { questions: [{ stem: id + " 题干", type: "short", answer: "示例" }] };
      }
      return base(method, params);
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("习题库"));
    await user.click(await screen.findByRole("button", { name: "继续识别照片" }));
    await screen.findByText("third.png");
    await user.click(screen.getByRole("button", { name: "开始识别" }));
    const first = await screen.findByDisplayValue("first 题干");
    await user.type(first, "已校正");
    await user.click(screen.getByRole("button", { name: "重试剩余材料" }));
    await screen.findByRole("button", { name: "第 2 题" });
    expect(first).toHaveProperty("value", "first 题干已校正");
    expect(ids).toEqual(["first", "second", "third", "second", "third"]);
    await user.click(screen.getByRole("button", { name: "保存已校对题目" }));
    await waitFor(() => expect(fixture.entities.find(e => e.id === inbox.id)?.data.attachmentIds).toEqual(["third"]));
    expect(fixture.entities.filter(e => e.data.reviewed)).toHaveLength(2);
    expect(fixture.entities.find(e => e.data.stem === "first 题干已校正")?.data.subject).toBe("数学");
  });

  it("keeps pending photos out of paper selection and reopens their saved source", async () => {
    await fixture.bridge.request("entity.put", { kind: "question", data: { stem: "手机拍摄待识别", type: "short", answer: "", source: "photo-inbox", reviewed: false, attachmentIds: ["saved-photo"] } });
    await fixture.bridge.request("entity.put", { kind: "question", data: { stem: "已校对练习", type: "short", answer: "答案", reviewed: true } });
    const originalRequest = fixture.bridge.request;
    vi.spyOn(fixture.bridge, "request").mockImplementation(async (method, params) => method === "attachments.list" ? [{ id: "saved-photo", name: "原始照片.jpg", mimeType: "image/jpeg", size: 3, sha256: "fixture", createdAt: "2026-11-29T00:00:00Z" }] : originalRequest(method, params));
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("习题库"));
    await user.click(await screen.findByRole("button", { name: "继续识别照片" }));
    expect(await screen.findByText("原始照片.jpg")).toBeTruthy();
    await user.click(within(screen.getByRole("dialog", { name: "图片 / 文档识题" })).getByRole("button", { name: "关闭" }));
    await user.click(nav("试卷工坊"));
    await user.click(await screen.findByRole("button", { name: "新建试卷" }));
    await user.click(screen.getByRole("button", { name: "添加题目" }));
    await screen.findByRole("button", { name: "选入题目：已校对练习" });
    expect(screen.queryByRole("button", { name: "选入题目：手机拍摄待识别" })).toBeNull();
  });
  it("keeps unsaved original text when closing is cancelled", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(nav("课堂记录"));
    await user.click(
      await screen.findByRole("button", { name: "新建文字记录" }),
    );
    await user.type(screen.getByLabelText("记录内容"), "尚未保存的课堂观察");
    await user.click(
      within(screen.getByRole("dialog", { name: "新建文字记录" })).getByRole(
        "button",
        { name: "关闭面板" },
      ),
    );
    const confirmation = await screen.findByRole("dialog", {
      name: "放弃未保存的修改？",
    });
    await user.click(
      within(confirmation).getByRole("button", { name: "继续编辑" }),
    );
    expect(screen.getByLabelText("记录内容")).toHaveProperty(
      "value",
      "尚未保存的课堂观察",
    );
    expect(
      fixture.entities.filter((item) => item.kind === "record"),
    ).toHaveLength(0);
  });

  it("preserves saved sync secrets when changing only the storage address", async () => {
    fixture.syncConfig.endpoint = "https://old.example/dav";
    fixture.syncConfig.enabled = true;
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(screen.getByRole("tab", { name: "多设备同步" }));
    const endpoint = await screen.findByLabelText("远端地址");
    await waitFor(() =>
      expect(endpoint).toHaveProperty("value", "https://old.example/dav"),
    );
    await user.clear(endpoint);
    await user.type(endpoint, "https://new.example/dav");
    await user.click(screen.getByRole("button", { name: "保存同步设置" }));
    await waitFor(() =>
      expect(fixture.syncConfig.endpoint).toBe("https://new.example/dav"),
    );
    expect(fixture.syncConfig.password).toBe("preserved-password");
    expect(fixture.syncConfig.passphrase).toBe("preserved-passphrase");
    expect(fixture.syncConfig.accessKeyId).toBe("preserved-access-id");
  });

  it.each([undefined, "录音已停止，未收到音频。请检查麦克风后重新录音。"])(
    "shows the actual result when saving an interrupted recording (%s)", async (warning) => {
    fixture.audioStopWarning = warning;
    fixture.audioState = {
      state: "interrupted",
      recordId: "interrupted-record",
      error: "麦克风中断，已采集音频仍保留。",
    };
    fixture.entities.push({
      id: "interrupted-record",
      kind: "record",
      revision: 1,
      updatedAt: new Date().toISOString(),
      data: {
        title: "中断的课堂录音",
        text: "",
        source: "recording",
        status: "draft",
      },
    });
    const user = userEvent.setup();
    render(<App />);
    expect(
      await screen.findByText("麦克风中断，已采集音频仍保留。"),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "保存已录音频" }));
    if (warning) {
      expect(await screen.findByText(warning)).toBeTruthy();
      expect(screen.queryByText("录音已结束，原始音频已保存")).toBeNull();
      expect(screen.queryByRole("dialog", { name: "记录详情" })).toBeNull();
    } else {
      expect(await screen.findByRole("dialog", { name: "记录详情" })).toBeTruthy();
    }
    expect(fixture.entities.find((item) => item.id === "interrupted-record")).toBeTruthy();
  });

  it("opens native shortcut targets and surfaces worker failures without fake data", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("heading", { name: "今日工作台" });
    await act(async () =>
      fixture.emit({ type: "navigate", page: "records", action: "new" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "新建文字记录" }),
    ).toBeTruthy();
    await user.click(
      within(screen.getByRole("dialog", { name: "新建文字记录" })).getByRole(
        "button",
        { name: "关闭面板" },
      ),
    );
    await act(async () =>
      fixture.emit({ type: "worker.unavailable", message: "本地服务暂时中断" }),
    );
    expect(await screen.findByText("本地服务暂时中断")).toBeTruthy();
    expect(fixture.entities).toHaveLength(0);
  });
});
