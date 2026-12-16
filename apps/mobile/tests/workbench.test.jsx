import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { MARK_COLLECTION, WORKBENCH_NAMESPACE } from "@classmemo/shared";
import { setup } from "./workspace-fixture";
import App from "../App";
import { BackHandler } from "./native-controls";
import { photoQueue } from "../src/native/photo-queue";

let env;
const picker = vi.hoisted(() => ({
  audio: vi.fn(),
  photo: vi.fn(),
  microphone: vi.fn(),
  recorder: {},
}));
vi.mock("react-native", () => import("./native-controls"));
vi.mock("lucide-react-native", () => vi.importActual("lucide-react"));
vi.mock("react-native-safe-area-context", async () => {
  const { View } = await import("./native-controls");
  return {
    SafeAreaProvider: View,
    SafeAreaView: View,
    useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  };
});
vi.mock("../src/native/photo-queue", () => ({ photoQueue: { list: vi.fn(), acknowledge: vi.fn() } }));
vi.mock("expo-status-bar", () => ({ StatusBar: () => null }));
vi.mock("expo-navigation-bar", () => ({ NavigationBar: () => null }));
vi.mock("react-native-svg", () => ({ SvgXml: () => null }));
vi.mock("expo-application", () => ({
  applicationId: "site.classmemo.mobile",
  nativeApplicationVersion: "0.2.0",
  nativeBuildVersion: "1",
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
vi.mock("expo-crypto", () => ({ randomUUID: () => randomUUID() }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: picker.audio }));
vi.mock("expo-image-picker", () => ({
  getCameraPermissionsAsync: vi.fn(async () => ({ granted: true })),
  requestCameraPermissionsAsync: vi.fn(),
  launchCameraAsync: picker.photo,
  launchImageLibraryAsync: picker.photo,
}));
vi.mock("expo-file-system", () => ({ File: class {} }));
vi.mock("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  useAudioRecorder: () => picker.recorder,
  useAudioRecorderState: () => ({
    isRecording: !!picker.recording,
    durationMillis: 0,
  }),
  useAudioPlayer: () => ({ play: vi.fn(), pause: vi.fn(), seekTo: vi.fn() }),
  useAudioPlayerStatus: () => ({ isLoaded: true, playing: false, duration: 1 }),
  setAudioModeAsync: async () => {},
  getRecordingPermissionsAsync: picker.microphone,
  requestRecordingPermissionsAsync: vi.fn(),
}));
vi.mock("../src/data", async (importer) => ({
  ...(await importer()),
  openMobileWorkspace: () =>
    picker.start ? picker.start() : Promise.resolve(env.workspace),
}));

beforeEach(async () => {
  vi.stubGlobal("__DEV__", true);
  delete picker.start;
  photoQueue.list.mockReset().mockResolvedValue([]);
  photoQueue.acknowledge.mockReset().mockResolvedValue();
  picker.recording = false;
  picker.recorder = {
    prepareToRecordAsync: async () => {},
    record: () => {
      picker.recording = true;
    },
    stop: async () => {
      picker.recording = false;
    },
  };
  picker.microphone.mockResolvedValue({ granted: false, canAskAgain: false });
  env = await setup();
  picker.audio.mockResolvedValue({ canceled: true });
  picker.photo.mockResolvedValue({ canceled: true });
});
afterEach(async () => {
  cleanup();
  await env.close();
  vi.unstubAllGlobals();
});

async function click(name, role = "button") {
  const node = await screen.findByRole(role, { name, exact: true });
  await waitFor(() => expect(node.disabled).toBe(false));
  fireEvent.click(node);
}
const field = (label, value) =>
  fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
const visibleLabel = (text, node) =>
  text === node.textContent &&
  node.tagName === "SPAN" &&
  node.childElementCount === 0 &&
  !node.closest("[hidden]");
const find = (value) =>
  screen.findByText((_, node) => visibleLabel(value, node));
const back = () =>
  act(() => {
    BackHandler.back();
  });
const all = async (kind) =>
  (await env.workspace.request("entity.list", { kind })).items;
const put = (kind, data) => env.workspace.request("entity.put", { kind, data });
const boot = async () => {
  render(<App />);
  await find("今日工作台");
};
const close = () => click("关闭页面");

it("opens the empty phone workspace and records a cross-class note, class, student and follow-up through visible controls", async () => {
  await boot();
  field("随手记正文", "课间的一句话");
  await click("记下");
  await waitFor(async () =>
    expect((await all("record"))[0]?.data.text).toBe("课间的一句话"),
  );
  await click("学生", "tab");
  await click("新建班级");
  await click("保存班级");
  await find("请填写班级名称。");
  field("班级名称", "审查班");
  field("年级", "七年级");
  field("学科", "语文");
  field("班级备注", "测试备注");
  await click("保存班级");
  await waitFor(async () => expect(await all("class")).toHaveLength(1));
  await click("添加学生");
  field("学生姓名", "林同学");
  field("学号", "001");
  field("别名", "小林");
  field("备注", "阅读");
  await click("设为重点关注", "checkbox");
  await click("保存学生");
  await waitFor(async () =>
    expect((await all("student"))[0]?.data.focused).toBe(true),
  );
  await click("工作台", "tab");
  await click("全部待办");
  await click("添加跟进事项");
  field("跟进内容", "明天带课本");
  await click("明天");
  await click("今天");
  await click("不设置");
  await click("保存跟进事项");
  await waitFor(async () =>
    expect((await all("todo"))[0]?.data.content).toBe("明天带课本"),
  );
  await close();
  await click("记录", "tab");
  await click("随手记");
  field("随手记正文", "第二条笔记");
  await click("记下");
  await waitFor(async () => expect(await all("record")).toHaveLength(2));
});

const tapText = async (text) => {
  const el = await find(text);
  const button = el.closest("button");
  expect(button).toBeTruthy();
  fireEvent.click(button);
};

it("reopens past and future lessons, today's sixth lesson and excludes timetable adjustments", async () => {
  const now = new Date();
  const date = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
  for (let i = 1; i <= 6; i++)
    await put("lesson", { title: "课 " + i, date, status: "planned" });
  await put("lesson", {
    title: "调课记录",
    date,
    status: "planned",
    upstream: { namespace: "teacher-workbench-v3", collection: "changes" },
  });
  await boot();
  await click("安排课程");
  field("课程标题", "未来的一课");
  field("日期（YYYY-MM-DD）", "2030-05-06");
  field("教学目标", "复习");
  field("开始时间", "09:00");
  field("结束时间", "09:40");
  field("课堂内容与课后反思", "提问");
  await click("保存课程");
  await waitFor(async () => expect(await all("lesson")).toHaveLength(8));
  await click("全部课程");
  await find("未来的一课");
  for (let i = 1; i <= 6; i++) await find("课 " + i);
  expect(screen.queryByText("调课记录")).toBeNull();
  field("搜索课程", "未来");
  await waitFor(() =>
    expect(
      screen.queryByText((_, node) => visibleLabel("课 1", node)),
    ).toBeNull(),
  );
  await tapText("未来的一课");
  await click("本节课已完成", "checkbox");
  await click("保存课程");
  await waitFor(async () =>
    expect(
      (await all("lesson")).find((x) => x.data.title === "未来的一课")?.data
        .status,
    ).toBe("completed"),
  );
});

it("reviews all question filters, reveals answers, edits and confirms deletion of a manual question", async () => {
  await boot();
  await click("题库", "tab");
  await click("拍题 / 导入");
  await click("开始识别");
  await find("请先拍照、选图或输入题目文字。");
  await click("从相册选择");
  await close();
  await click("手动录题");
  await click("题型：简答题");
  await click("单选题");
  field("题干", "2+2 等于？");
  field("选项", "3\n4");
  field("参考答案", "B");
  field("解析", "相加");
  await click("学科、知识点与来源");
  field("学科", "数学");
  field("年级", "一年级");
  field("知识点", "加法、计算");
  field("题目来源", "课堂");
  await click("难度：适中");
  await click("基础");
  await click("保存校对后的题目");
  await find("2+2 等于？");
  await click("查看答案");
  await find("答案：B");
  await click("收起答案");
  await click("待处理", "tab");
  await waitFor(() => expect(screen.queryByText("2+2 等于？")).toBeNull());
  await click("已校对", "tab");
  await click("编辑题目");
  await click("删除习题");
  await click("取消");
  await click("删除习题");
  await click("删除习题");
  await waitFor(async () => expect(await all("question")).toHaveLength(0));
  await click("全部", "tab");
  await click("下拉刷新");
});

it("opens microphone settings, cancels file picker, imports audio, and reaches task and source record", async () => {
  await boot();
  await click("记录", "tab");
  await click("录音");
  await click("开始录音");
  await click("去设置开启麦克风");
  await close();
  await click("导入");
  await click("选择音频并导入");
  expect(picker.audio).toHaveBeenCalled();
  expect(screen.queryByText("原始音频已保存，转写在后台处理")).toBeNull();
  const uri = join(env.dir, "aud-fixture.m4a");
  await writeFile(uri, Buffer.from("synthetic audio bytes"));
  picker.audio.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri, name: "课后.m4a", mimeType: "audio/mp4" }],
  });
  await click("选择音频并导入");
  await waitFor(async () => expect(await all("record")).toHaveLength(1));
  await click("处理任务");
  await click("查看原始记录");
  await find("记录详情");
  await close();
  await close();
  await click("筛选记录");
  await click("草稿", "tab");
  await click("待确认", "tab");
  await click("已归档", "tab");
  await click("全部", "tab");
});

it("groups records by local update day, shows measured audio duration, and keeps active filters visible after collapse", async () => {
  const audio = await put("record", { source: "recording", title: "课堂原音", text: "", duration: 222.7, status: "draft" });
  const note = await put("record", { source: "text", title: "课间便签", text: "纸质作业已收", status: "draft" });
  const changeDate = env.raw.prepare("UPDATE entities SET updated_at=? WHERE id=?");
  changeDate.run(new Date(2022, 10, 7, 14, 3).toISOString(), audio.id);
  changeDate.run(new Date(2022, 10, 6, 8, 5).toISOString(), note.id);
  await boot();
  await click("记录", "tab");
  await find("2022年11月7日 星期一");
  await find("2022年11月6日 星期日");
  await find("14:03");
  await screen.findByText(/课堂录音 · 03:42/);
  expect(screen.queryByText("00:00")).toBeNull();
  expect(screen.queryByLabelText("观察标签")).toBeNull();
  await click("筛选记录");
  field("观察标签", "不存在的标签");
  await click("筛选记录");
  await find("筛选 · 不存在的标签");
  await find("没有找到相关记录");
  await click("清除筛选");
  await find("课间便签");
});

it("chooses sync backends, protects dirty edits, edits a template and configures a model", async () => {
  await boot();
  await click("设置");
  await tapText("多设备同步");
  await find("仅在本机使用");
  await click("设置连接");
  field("用户名", "teacher");
  field("访问密码", "temporary");
  await click("存储方式：WebDAV");
  await click("S3 兼容存储");
  field("远端存储地址", "https://storage.invalid");
  field("Bucket 存储桶", "fixtures");
  field("Region 区域", "cn-1");
  field("同步目录前缀", "class");
  field("Access Key ID", "local");
  field("Secret Access Key", "fixture");
  field("同步加密口令", "fixture-for-ui");
  expect(screen.getByRole("button", { name: "立即同步" }).disabled).toBe(true);
  back();
  await click("取消");
  expect(screen.getByLabelText("Bucket 存储桶").value).toBe("fixtures");
  await close();
  await click("放弃修改");
  await tapText("模型与语音");
  await click("AI 整理模板");
  await click("新建模板");
  field("模板名称", "阅读课");
  field("整理要求", "用完整句子简要归纳。");
  await click("保存模板");
  await close();
  await click("添加模型服务");
  field("服务名称", "教师端模型");
  field("服务地址", "https://model.invalid/v1");
  field("模型 ID", "example");
  field("API 密钥", "synthetic");
  field("语言", "zh");
  await click("高级协议配置");
  field("附加参数 JSON", "{");
  await click("保存服务配置");
  await screen.findByRole("alert");
  field("附加参数 JSON", "{}");
  await click("保存服务配置");
  await find("教师端模型");
  await close();
  await click("查看后台处理任务");
  await find("没有后台任务");
});

it("opens dates, homework, class management and a student's events, source and editable follow-up", async () => {
  const cls = await put("class", { name: "七班" });
  const student = await put("student", {
    name: "顾同学",
    number: "02",
    classIds: [cls.id],
  });
  await put("todo", {
    studentId: student.id,
    classId: cls.id,
    content: "周五跟进",
    done: false,
  });
  await boot();
  await click("查看作业登记");
  await find("作业登记");
  await close();
  await click("切换班级，当前全部班级");
  await tapText("七班");
  await click("学生", "tab");
  await tapText("顾同学");
  await click("跟进事项", "tab");
  await click("周五跟进", "checkbox");
  await waitFor(async () =>
    expect((await all("todo"))[0].data.done).toBe(true),
  );
  await click("周五跟进", "checkbox");
  await click("成绩与错题", "tab");
  await click("成长观察", "tab");
  field("观察标签", "阅读");
  await click("生成小结");
  await click("生成小结草稿");
  await screen.findByRole("alert");
  await close();
  await click("编辑学生档案");
  field("学生姓名", "顾同学乙");
  await close();
  await click("取消");
  await click("保存学生");
  await waitFor(async () =>
    expect((await all("student"))[0].data.name).toBe("顾同学乙"),
  );
});

it("keeps a camera image offline across a close, recovers a removed draft and files the checked question", async () => {
  const uri = join(env.dir, "photo.png");
  await writeFile(uri, Buffer.from("image-fixture"));
  picker.photo.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri, fileName: "课堂拍题.png", mimeType: "image/png" }],
  });
  await boot();
  await click("题库", "tab");
  await click("拍题 / 导入");
  await click("拍摄题目");
  await find("原图已存到本机，离线也能查看。");
  field("或粘贴题目文字", "照片提示");
  await click("保存待识别，稍后继续");
  await click("待处理", "tab");
  await click("继续识别 / 手工录题");
  await click("对照照片手工录题");
  field("题干", "已校对的拍题");
  field("参考答案", "原始答案");
  await click("移除当前题目");
  await click("取消");
  expect(screen.getByLabelText("题干").value).toBe("已校对的拍题");
  await click("移除当前题目");
  await click("移除题目");
  await click("对照照片手工录题");
  field("题干", "重录题干");
  field("参考答案", "答案");
  await click("保存已校对题目");
  await click("已校对", "tab");
  await find("重录题干");
  expect((await all("question"))[0].data.attachmentIds).toHaveLength(1);
});

it("confirms a handwritten observation and follow-up and reopens the source from the student's file", async () => {
  const cls = await put("class", { name: "八班" });
  const student = await put("student", { name: "许同学", classIds: [cls.id] });
  await put("record", {
    title: "阅读观察笔记",
    text: "今天主动朗读",
    status: "draft",
    source: "text",
  });
  await boot();
  await click("记录", "tab");
  await tapText("阅读观察笔记");
  await click("手动观察");
  await click("关联学生：待确认 / 不关联");
  field("搜索姓名、标题或关键词", "许");
  await tapText("许同学");
  field("候选姓名", "小许");
  field("观察内容", "主动朗读");
  field("补充标签", "古诗、诗歌");
  field("后续跟进", "下周朗读");
  await click("确认归档观察与待办");
  await waitFor(async () =>
    expect((await all("todo"))[0]?.data.classId).toBe(cls.id),
  );
  await close();
  await click("学生", "tab");
  await tapText("许同学");
  await tapText("古诗");
  await click("查看原始记录");
  await find("记录详情");
  await click("删除这条记录");
  await click("取消");
  await close();
  await click("跟进事项", "tab");
  await click("下周朗读", "checkbox");
  expect((await all("event"))[0].data.studentId).toBe(student.id);
});

it("pages through students and searches alias; edits, archives a class and clears an unmatched picker search", async () => {
  const names = [];
  for (let i = 1; i <= 8; i++)
    names.push(await put("class", { name: "第" + i + "班" }));
  for (let i = 1; i <= 26; i++)
    await put("student", {
      name: "学生" + i,
      classIds: [names[0].id],
      aliases: ["称呼" + i],
    });
  await boot();
  await click("学生", "tab");
  await click("下一页");
  await click("上一页");
  field("搜索姓名、学号或别名", "称呼12");
  await find("学生12");
  await click("班级管理");
  field("搜索班级名称", "第8班");
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "编辑班级" })).toHaveLength(1),
  );
  await click("编辑班级");
  await click("归档这个班级，保留历史资料", "checkbox");
  await click("保存班级");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "保存班级" })).toBeNull(),
  );
  await close();
  await click("工作台", "tab");
  await click("安排课程");
  await click(/关联班级：/);
  field("搜索选项", "没有这个班");
  await find("没有匹配的选项");
  await click("清除搜索");
  await click("第1班");
  await close();
  await click("放弃修改");
});

it("retains ownership of Android Back when a covered sheet becomes busy", async () => {
  const { Sheet } = await import("../src/components/common");
  const first = vi.fn(),
    top = vi.fn();
  const layers = (busy) => (
    <>
      <Sheet title="第一层" onClose={first} busy={busy} />
      <Sheet title="第二层" onClose={top} />
    </>
  );
  const view = render(layers(false));
  view.rerender(layers(true));
  back();
  expect(top).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});

it("displays an explicit empty choice and saves enabled WebDAV configuration locally without sending it", async () => {
  await boot();
  await click("查看作业登记");
  await click("班级：请选择");
  await find("暂无可选项");
  await close();
  await close();
  await click("设置");
  await tapText("多设备同步");
  await find("仅在本机使用");
  await click("设置连接");
  await click("管理已保存凭据");
  await click("收起凭据管理");
  await click("同步原始录音、图片和文档附件", "checkbox");
  field("远端存储地址", "https://store.invalid/class");
  field("用户名", "teacher");
  field("同步目录前缀", "sample");
  await click("保存设置");
  await find("同步设置已保存");
  expect((await env.workspace.request("sync.status")).config.endpoint).toBe(
    "https://store.invalid/class",
  );
});

it("previews a desktop WebDAV connection only on first setup, and saves it on confirmation", async () => {
  env.native.fetch = vi.fn(() => { throw new Error("Unexpected network request"); });
  await boot();
  await click("设置");
  await tapText("多设备同步");
  await click("设置连接");
  const endpoint = "https://dav.example.edu/teachers";
  const handoff = "ClassMemo-WebDAV/1 " + JSON.stringify({ endpoint, prefix: "高一/备课" });
  await find("可输入 WebDAV 地址，或在这里粘贴从电脑复制的连接信息。");
  field("远端存储地址", "https://another.example.edu");
  field("用户名", "旧账号");
  field("访问密码", "old-password");
  field("同步加密口令", "old-passphrase");
  field("远端存储地址", "ClassMemo-WebDAV/1 {");
  await screen.findByRole("alert");
  expect(screen.getByLabelText("远端存储地址").value).toBe("https://another.example.edu");
  expect(screen.getByLabelText("用户名").value).toBe("旧账号");
  expect(screen.getByRole("button", { name: "保存设置" }).disabled).toBe(true);
  field("远端存储地址", handoff);
  expect(screen.getByLabelText("远端存储地址").value).toBe(endpoint);
  expect(screen.getByLabelText("同步目录前缀").value).toBe("高一/备课");
  expect(screen.getByLabelText("用户名").value).toBe("");
  expect(screen.getByLabelText("访问密码").value).toBe("");
  expect(screen.getByLabelText("同步加密口令").value).toBe("");
  field("用户名", "教师");
  field("远端存储地址", handoff);
  expect(screen.getByLabelText("用户名").value).toBe("教师");
  field("远端存储地址", "ClassMemo-WebDAV/1 " + JSON.stringify({ endpoint, prefix: "" }));
  expect(screen.getByLabelText("同步目录前缀").value).toBe("");
  expect(screen.getByPlaceholderText("留空使用远端地址的根目录")).toBeTruthy();
  expect((await env.workspace.request("sync.status")).config.endpoint).toBe("");
  expect(env.native.fetch).not.toHaveBeenCalled();
  await click("保存设置");
  await find("同步设置已保存");
  expect((await env.workspace.request("sync.status")).config).toMatchObject({ endpoint, prefix: "" });
  field("远端存储地址", handoff);
  expect(screen.getByLabelText("远端存储地址").value).toBe(handoff);
  expect(screen.getByLabelText("同步目录前缀").value).toBe("");
  expect(env.native.fetch).not.toHaveBeenCalled();
});

it("keeps desktop handoff recognition out of the S3 form", async () => {
  await boot();
  await click("设置");
  await tapText("多设备同步");
  await click("设置连接");
  await click("存储方式：WebDAV");
  await click("S3 兼容存储");
  field("同步目录前缀", "s3-folder");
  const handoff = 'ClassMemo-WebDAV/1 {"endpoint":"https://dav.example.edu","prefix":"other"}';
  field("远端存储地址", handoff);
  expect(screen.getByLabelText("远端存储地址").value).toBe(handoff);
  expect(screen.getByLabelText("同步目录前缀").value).toBe("s3-folder");
});

it("resolves divergent device snapshots by choosing a version or editing a merge", async () => {
  for (const name of ["甲班", "乙班", "丙班"]) {
    const local = await put("class", { name });
    const remote = {
      ...local,
      data: { name: name + "改" },
      deviceId: "other-device",
      changeId: randomUUID(),
    };
    const conflict = {
      id: randomUUID(),
      entityId: local.id,
      local,
      remote,
      createdAt: new Date().toISOString(),
    };
    env.raw
      .prepare("INSERT INTO conflicts VALUES(?,?,?,?)")
      .run(conflict.id, local.id, remote.changeId, JSON.stringify(conflict));
  }
  await boot();
  await click("设置");
  await tapText("多设备同步");
  await tapText("甲班");
  await close();
  await tapText("甲班");
  await click("使用本机版本");
  await tapText("乙班");
  await click("使用另一设备版本");
  await tapText("丙班");
  await click("手动合并（高级）");
  await click("收起高级合并");
  await click("手动合并（高级）");
  field("合并后的数据 JSON", "{");
  await click("收起高级合并");
  await close();
  await click("取消");
  await click("使用另一设备版本");
  await click("取消");
  await click("手动合并（高级）");
  expect(screen.getByLabelText("合并后的数据 JSON").value).toBe("{");
  await click("保存合并版本");
  await find("合并内容需要是有效 JSON 对象。");
  field("合并后的数据 JSON", '{"name":"合并班"}');
  await click("保存合并版本");
  await waitFor(async () =>
    expect(await env.workspace.request("sync.conflicts")).toHaveLength(0),
  );
});

it("changes provider protocol, defaults, local weights, credentials, discovered models and system voice", async () => {
  await env.workspace.request("providers.save", {
    profile: {
      id: "fixture",
      name: "模型端",
      location: "local",
      protocol: "openai-compatible",
      enabled: true,
      capabilities: ["text"],
      model: "model",
      baseUrl: "http://127.0.0.1:35000/v1",
    },
    apiKey: "temp",
  });
  env.native.fetch = async () =>
    new Response(JSON.stringify({ data: [{ id: "reader" }] }), {
      headers: { "Content-Type": "application/json" },
    });
  await boot();
  await click("设置");
  await tapText("模型与语音");
  const scope = async (name, action) => {
    const text = await find(name);
    const candidates = screen.getAllByRole("button", { name: action });
    let node = text.parentElement;
    while (node && !candidates.some((b) => node.contains(b)))
      node = node.parentElement;
    fireEvent.click(candidates.find((b) => node.contains(b)));
  };
  await scope("模型端", "编辑模型服务");
  await click("运行位置：本地服务");
  await click("云端服务");
  field("服务地址", "https://model.invalid/v1");
  await click("读取服务中的模型列表");
  await click(/可选模型：/);
  await click("reader");
  await click("视觉识别", "checkbox");
  await click("默认视觉识别", "checkbox");
  await click("清除本机已保存的密钥", "checkbox");
  await click("启用此服务", "checkbox");
  await click("启用此服务", "checkbox");
  await click("保存服务配置");
  await scope("模型端", "连接测试");
  await scope("模型端", "编辑模型服务");
  await click("接口协议：OpenAI 兼容接口");
  await click("手机本地语音引擎");
  field("手机本地模型目录", "/models");
  await close();
  await click("放弃修改");
  await scope("模型端", "移除此服务");
  await click("取消");
  await scope("模型端", "移除此服务");
  await click("移除服务");
  await click("添加模型服务");
  field("服务名称", "本机朗读");
  await click("接口协议：OpenAI 兼容接口");
  await click("系统语音朗读");
  field("Voice / 声音 ID", "voice-a");
  await click("保存服务配置");
  await scope("本机朗读", "试听语音");
  await scope("本机朗读", "停止");
});

it("sees all homework assignments and switches classes or assignments using locally synchronized data", async () => {
  const first = await put("class", { name: "早班" }),
    second = await put("class", { name: "午班" });
  await put("student", { name: "刘同学", classIds: [first.id], number: "1" });
  const missing = await put("student", { name: "王同学", classIds: [first.id], number: "10" });
  for (const [i, title] of ["课后练习", "阅读作业"].entries()) {
    const id = "hw-" + i;
    await put("workstation", {
      namespace: WORKBENCH_NAMESPACE,
      collection: "hw",
      key: id,
      classId: first.id,
      value: { id, cid: first.id, title, date: "2026-09-10" },
    });
    await put("workstation", {
      namespace: WORKBENCH_NAMESPACE,
      collection: MARK_COLLECTION,
      key: JSON.stringify([first.id, id, missing.id]),
      classId: first.id,
      studentId: missing.id,
      value: { cid: first.id, aid: id, sid: missing.id, status: "miss" },
    });
  }
  await boot();
  await click("切换班级，当前全部班级");
  await tapText("早班");
  await click("查看作业登记");
  await click(/作业：/);
  await click("2026-09-10 · 阅读作业");
  await find("1 刘同学");
  await click("未交 1 人");
  await find("10 王同学");
  expect(screen.queryByText("1 刘同学")).toBeNull();
  field("搜索姓名或学号", "刘");
  await find("没有符合条件的学生");
  await click("查看全部学生");
  await find("1 刘同学");
  await click("未登记 1 人");
  expect(screen.queryByText("10 王同学")).toBeNull();
  await click("班级：早班");
  await click("午班");
  await find("该班暂无已同步的作业。");
});

it("reopens, completes and restores the same follow-up from home and its class list", async () => {
  const cls = await put("class", { name: "六班" });
  await put("student", { name: "吴同学", classIds: [cls.id] });
  await boot();
  await click("添加待办");
  field("跟进内容", "发练习");
  await click("关联班级：不限定班级");
  await click("六班");
  await click("关联学生：待确认 / 不关联");
  await tapText("吴同学");
  field("计划日期（YYYY-MM-DD）", "2030-03-03");
  await click("今天");
  await click("保存跟进事项");
  await tapText("发练习");
  await click("关闭页面");
  await click("完成 发练习", "checkbox");
  await click("撤销");
  await click("完成 发练习", "checkbox");
  await click("全部待办");
  await click("已完成", "tab");
  await click("发练习", "checkbox");
  await click("撤销");
  await click("发练习", "checkbox");
  await click("待跟进", "tab");
  await tapText("发练习");
  await click("已经完成", "checkbox");
  await click("保存跟进事项");
  await waitFor(async () =>
    expect((await all("todo"))[0].data.done).toBe(true),
  );
});

it("retries initialization and returns to the action that failed when local data could not be read", async () => {
  picker.start = vi
    .fn()
    .mockRejectedValueOnce(new Error("临时读取失败"))
    .mockResolvedValue(env.workspace);
  render(<App />);
  await find("工作空间未能打开");
  await click("重新打开工作空间");
  await find("今日工作台");
  const request = env.workspace.request;
  let fail = true;
  env.workspace.request = (name, params) =>
    name === "entity.list" && params.kind === "student" && fail
      ? ((fail = false), Promise.reject(new Error("名单暂不可读")))
      : request(name, params);
  await click("学生", "tab");
  await find("名单暂不可读");
  await click("重试");
  await find("从你的第一个班级开始");
});

it("checks AI drafts question by question and edits a source-linked summary before saving", async () => {
  const cls = await put("class", { name: "五班" }),
    student = await put("student", { name: "胡同学", classIds: [cls.id] });
  const source = await put("record", {
    title: "阅读材料",
    text: "胡同学主动举手",
    source: "text",
    status: "draft",
    studentIds: [student.id],
  });
  await env.workspace.request("providers.save", {
    profile: {
      id: "fixture",
      name: "课堂模型",
      location: "local",
      protocol: "openai-compatible",
      enabled: true,
      capabilities: ["text", "vision"],
      defaults: ["text", "vision"],
      model: "example",
      baseUrl: "http://127.0.0.1:35000/v1",
    },
  });
  let reply = {
    questions: [
      { type: "short", stem: "第一道", answer: "甲" },
      { type: "short", stem: "第二道", answer: "乙" },
    ],
  };
  env.native.fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify(reply) } }],
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  await boot();
  await click("题库", "tab");
  await click("拍题 / 导入");
  field("或粘贴题目文字", "第一道，第二道");
  await click("文本理解服务：使用默认服务");
  await click("课堂模型 · 本地");
  await click("开始识别");
  await click("第 2 题");
  expect(screen.getByLabelText("题干").value).toBe("第二道");
  await click("第 1 题");
  await click("保存已校对题目");
  await waitFor(async () => expect(await all("question")).toHaveLength(2));
  await click("学生", "tab");
  await tapText("胡同学");
  await click("生成小结");
  await click("文本理解服务：使用默认服务");
  await click("课堂模型 · 本地");
  reply = { summary: "依据举手观察", sources: [source.id] };
  await click("生成小结草稿");
  await screen.findByLabelText("小结草稿");
  field("小结草稿", "小结已校对");
  await click("确认保存小结");
  await click("查看小结依据 1");
  await find("记录详情");
  reply = {
    observations: [{ summary: "主动发言", candidateName: "胡同学", todos: [] }],
  };
  await click("AI 整理");
  await screen.findByLabelText("观察内容");
  await click("移除这条观察");
  await click("取消");
  await click("移除这条观察");
  await click("移除观察");
  await click("手动观察");
  const first = screen.getAllByRole("checkbox")[0];
  fireEvent.click(first);
  field("候选姓名", "胡同学");
  field("观察内容", "校对后的观察");
  await click("保存记录");
  await waitFor(async () =>
    expect(
      (await all("record"))[0].data.observationDraft.observations[0].summary,
    ).toBe("校对后的观察"),
  );
});

it("protects template and question edits including whitespace-only multiple choice items", async () => {
  await boot();
  await click("设置");
  await tapText("模型与语音");
  await click("AI 整理模板");
  await click("新建模板");
  field("模板名称", "保留草稿");
  await click("返回模板列表");
  await click("取消");
  expect(screen.getByLabelText("模板名称").value).toBe("保留草稿");
  await click("返回模板列表");
  await click("放弃修改");
  await close();
  await close();
  await close();
  await click("题库", "tab");
  await click("手动录题");
  await click("题型：简答题");
  await click("单选题");
  field("题干", "选项完整性");
  field("选项", "有效\n  ");
  field("参考答案", "A");
  await click("保存校对后的题目");
  await find("选择题至少需要两个选项，每行一个，不能留空。");
  await click("题型：单选题");
  await click("简答题");
  await click("保存校对后的题目");
  await waitFor(async () => expect(await all("question")).toHaveLength(1));
  expect((await all("question"))[0].data.options).toBeUndefined();
});

it("uses paging on every teaching list, carries edit forms back to their originating list and searches a cleared result", async () => {
  const cls = await put("class", { name: "分页班" });
  const student = await put("student", {
    name: "分页学生",
    classIds: [cls.id],
  });
  const source = await put("record", {
    title: "分页原始材料",
    text: "全天观察",
    source: "text",
    status: "confirmed",
    studentIds: [student.id],
  });
  for (let i = 0; i < 26; i++) {
    await put("class", { name: "分页班" + i });
    await put("student", { name: "同学" + i, classIds: [cls.id] });
    await put("todo", { content: "待办" + i, classId: cls.id, done: false });
    await put("lesson", {
      title: "课" + i,
      date: "2030-09-01",
      status: "planned",
    });
    await put("question", {
      stem: "评估" + i,
      type: "short",
      answer: "1",
      reviewed: true,
    });
    await put("record", {
      title: "分页记录" + i,
      text: "正文" + i,
      source: "text",
      status: "draft",
    });
    await put("event", {
      summary: "观察" + i,
      studentId: student.id,
      classId: cls.id,
      recordId: source.id,
      occurredAt: new Date().toISOString(),
    });
  }
  await boot();
  await click("全部课程");
  await click("下一页");
  await click("上一页");
  await close();
  await click("全部待办");
  await click("下一页");
  await click("上一页");
  await click("添加跟进事项");
  await click("关联学生：待确认 / 不关联");
  await click("下一页");
  await click("上一页");
  await close();
  await click("关联学生：待确认 / 不关联");
  await click("不关联 / 待确认");
  await close();
  await close();
  await click("全部记录");
  await click("下一页");
  await click("上一页");
  await click("下拉刷新");
  field("搜索记录标题或内容", "全天观察");
  await click("筛选记录");
  field("观察标签", "");
  await tapText("分页原始材料");
  await click("下一页");
  await click("上一页");
  await click("关闭");
  await click("随手记");
  await close();
  await click("学生", "tab");
  await click("下拉刷新");
  await click("班级管理");
  await click("下一页");
  await click("上一页");
  await click("新建班级");
  await close();
  await click("全部班级");
  field("搜索姓名、学号或别名", "分页学生");
  await tapText("分页学生");
  await click("下一页");
  await click("上一页");
  await close();
  await click("题库", "tab");
  await click("下一页");
  await click("上一页");
  field("搜索题干、学科或知识点", "评估0");
  await waitFor(() =>
    expect(screen.getAllByRole("button", { name: "编辑题目" })).toHaveLength(1),
  );
  await click("编辑题目");
  await close();
});

it("reopens an audio note, compares its transcript, preserves edits on cancel and submits transcription", async () => {
  const path = join(env.dir, "interview.m4a");
  await writeFile(path, Buffer.from("fixture"));
  const attachment = await env.workspace.importAttachment(
    path,
    "语音.m4a",
    "audio/mp4",
  );
  await put("record", {
    title: "录音材料",
    text: "人工笔记",
    source: "import",
    status: "draft",
    transcript: "机器转写",
    attachmentId: attachment.id,
  });
  await boot();
  await tapText("录音材料");
  await click("播放原始录音");
  field("记录标题", "阅读录音");
  field("记录内容", "补记");
  await click("读取最新转写");
  await click("取消");
  await click("使用这份转写作为正文");
  await click("取消");
  await click("使用这份转写作为正文");
  await click("使用这份转写");
  await waitFor(() =>
    expect(screen.getByLabelText("记录内容").value).toBe("机器转写"),
  );
  await click("关联班级：不限定班级");
  await click("不限定班级");
  await click("重新转写原始录音");
  await close();
  await click("重新转写原始录音");
  await click("语音转写服务：使用默认服务");
  await click("使用默认服务");
  await click("提交转写");
  await waitFor(async () =>
    expect((await env.workspace.request("tasks.list")).length).toBeGreaterThan(
      0,
    ),
  );
});

it("continues a mock microphone session across tabs and retries a failed file read from the persistent recording bar", async () => {
  const uri = join(env.dir, "recorder.m4a");
  picker.recorder.uri = uri;
  picker.microphone.mockResolvedValue({ granted: true, canAskAgain: true });
  await boot();
  await click("课堂录音");
  await click("关联班级：不限定班级");
  await click("不限定班级");
  await click("语音转写服务：使用默认服务");
  await click("使用默认服务");
  await click("开始录音");
  await click("关闭页面");
  await click("学生", "tab");
  back();
  await find("课堂录音");
  await close();
  await click("结束保存");
  await screen.findByRole("button", { name: "重试保存" });
  expect(await all("record")).toHaveLength(0);
  await writeFile(uri, Buffer.from("synthetic mic result"));
  await click("重试保存");
  await waitFor(async () =>
    expect(
      (await all("record")).filter((r) => r.data.source === "recording"),
    ).toHaveLength(1),
  );
});

it("recovers when a long sync error is shown, and reopens the device store when a release has a configured listing", async () => {
  const config = (await import("expo-constants")).default;
  const { Linking } = await import("./native-controls");
  config.expoConfig.extra = {
    androidStoreUrl: "https://sj.qq.com/appdetail/site.classmemo.mobile",
  };
  Linking.openURL = vi.fn().mockRejectedValue(new Error("无法打开商店"));
  vi.stubGlobal("__DEV__", false);
  await boot();
  await click("设置");
  await click("数据与版本");
  await click("在应用商店查看更新");
  await find("无法打开商店");
  expect(Linking.openURL).toHaveBeenCalledOnce();
  delete config.expoConfig.extra;
});

it("keeps a newer class name and the merge editor open when a conflict changes during comparison", async () => {
  const local = await put("class", { name: "原班名" });
  const remote = {
    ...local,
    data: { name: "远端班名" },
    deviceId: "other",
    changeId: randomUUID(),
  };
  const conflict = {
    id: randomUUID(),
    entityId: local.id,
    local,
    remote,
    createdAt: new Date().toISOString(),
  };
  env.raw
    .prepare("INSERT INTO conflicts VALUES(?,?,?,?)")
    .run(conflict.id, local.id, remote.changeId, JSON.stringify(conflict));
  await boot();
  await click("设置");
  await tapText("多设备同步");
  await tapText("原班名");
  await click("手动合并（高级）");
  field("合并后的数据 JSON", '{"name":"草稿"}');
  await act(() =>
    env.workspace.request("entity.put", {
      kind: "class",
      id: local.id,
      expectedRevision: local.revision,
      data: { name: "刚刚更新" },
    }),
  );
  await click("保存合并版本");
  await find("此内容刚在本机更新。请保留需要的文字，重新打开比较后再处理。");
  expect(screen.getByLabelText("合并后的数据 JSON").value).toBe(
    '{"name":"草稿"}',
  );
  expect((await all("class"))[0].data.name).toBe("刚刚更新");
  await close();
  await click("放弃修改");
  await tapText("刚刚更新");
  await click("使用本机版本");
  await waitFor(async () =>
    expect(await env.workspace.request("sync.conflicts")).toHaveLength(0),
  );
});

it("guides a new class and permissions from the screen where the teacher needs them", async () => {
  const audio = await import("expo-audio"),
    camera = await import("expo-image-picker");
  picker.microphone.mockResolvedValue({ granted: false, canAskAgain: true });
  audio.requestRecordingPermissionsAsync.mockResolvedValue({
    granted: false,
    canAskAgain: true,
  });
  camera.requestCameraPermissionsAsync.mockResolvedValue({
    granted: false,
    canAskAgain: true,
  });
  await boot();
  await click("管理班级");
  await close();
  await click("学生", "tab");
  await click("添加学生");
  field("学生姓名", "新生");
  await click("先创建班级");
  field("班级名称", "新生班");
  await click("保存班级");
  await click("新生班", "checkbox");
  await click("保存学生");
  await click("记录", "tab");
  await click("筛选记录");
  field("观察标签", "英语");
  await click("录音");
  await click("开始录音");
  await click("打开系统设置");
  await close();
  await click("导入");
  await click(/关联班级：/);
  await click("不限定班级");
  await click("语音转写服务：使用默认服务");
  await click("使用默认服务");
  await close();
  await click("题库", "tab");
  await click("拍题 / 导入");
  camera.getCameraPermissionsAsync.mockResolvedValueOnce({
    granted: false,
    canAskAgain: true,
  });
  await click("拍摄题目");
  await click("打开系统设置");
});

it("removes a saved pending photo only after confirmation and explicitly selects a safe student-paper figure", async () => {
  const path = join(env.dir, "p.png");
  await writeFile(path, Buffer.from("abc"));
  const attachment = await env.workspace.importAttachment(
    path,
    "p.png",
    "image/png",
  );
  const checked = await put("question", {
    type: "short",
    stem: "插图练习",
    answer: "甲",
    attachmentIds: [attachment.id],
    reviewed: true,
  });
  await boot();
  await click("题库", "tab");
  await click("编辑题目");
  await click("作为试卷附图（确认不含答案）", "checkbox");
  await click("保存校对后的题目");
  await waitFor(async () =>
    expect(
      (await all("question")).find((q) => q.id === checked.id)?.data
        .figureAttachmentIds,
    ).toEqual([attachment.id]),
  );
  await click("拍题 / 导入");
  picker.photo.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: path, fileName: "p.png", mimeType: "image/png" }],
  });
  await click("从相册选择");
  await click("换为纯文字输入（已存照片仍保留）");
  await close();
  await click("待处理", "tab");
  await click("删除待识别照片");
  await click("取消");
  await click("删除待识别照片");
  await click("删除");
  await waitFor(async () => expect(await all("question")).toHaveLength(1));
});

it("returns from a linked wrong question and retains the selected attachment and sync options across a form edit", async () => {
  const cls = await put("class", { name: "四班" }),
    st = await put("student", { name: "马同学", classIds: [cls.id] });
  const q = await put("question", {
      type: "short",
      stem: "错题材料",
      answer: "正解",
    }),
    exam = await put("assessment", {
      date: "2026-01-01",
      title: "测验",
      maxScore: 100,
    });
  await put("score", {
    studentId: st.id,
    assessmentId: exam.id,
    score: 80,
    wrongQuestionIds: [q.id],
  });
  await boot();
  await click("学生", "tab");
  await tapText("马同学");
  await click("成绩与错题", "tab");
  await click("查看错题 1");
  await find("错题材料");
  await close();
  await close();
  await click("设置");
  await tapText("多设备同步");
  await find("仅在本机使用");
  await click("启用多设备同步", "checkbox");
  await click("管理已保存凭据");
  await click("清除WebDAV 密码", "checkbox");
  await close();
  await click("放弃修改");
  await tapText("模型与语音");
  await click("添加模型服务");
  field("语言", "en");
  await close();
  await click("放弃修改");
  await click("AI 整理模板");
  await click("编辑启用模板");
  field("整理要求", "新要求");
  await click("恢复默认内容");
  await click("返回模板列表");
});

it("cancels a queued transcriber from the task list while its source remains playable", async () => {
  await env.workspace.request("providers.save", {
    profile: {
      id: "asr",
      name: "课堂转写",
      protocol: "openai-compatible",
      location: "local",
      capabilities: ["asr"],
      defaults: ["asr"],
      enabled: true,
      baseUrl: "http://127.0.0.1:35000/v1",
      model: "asr",
    },
  });
  env.native.fetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      const stop = () => reject(new Error("cancelled"));
      if (init.signal.aborted) stop();
      else init.signal.addEventListener("abort", stop, { once: true });
    });
  const uri = join(env.dir, "cancel.m4a");
  await writeFile(uri, "fixture");
  const a = await env.workspace.importAttachment(
    uri,
    "一段录音.m4a",
    "audio/mp4",
  );
  const t = await env.workspace.request("audio.import", {
    attachmentId: a.id,
    providerId: "asr",
  });
  await boot();
  await click("处理任务");
  await click("取消任务");
  await waitFor(async () =>
    expect(
      (await env.workspace.request("tasks.list")).find(
        (task) => task.id === t.id,
      ).status,
    ).toBe("cancelled"),
  );
  await click("查看原始记录");
  await click("文本理解服务：使用默认服务");
  await click("使用默认服务");
  await click("重新转写原始录音");
  await find("重新转写");
  await close();
  await find("记录详情");
});

it("dismisses a long status, leaves a slow sync load and retries homework sync offline", async () => {
  const request = env.workspace.request;
  let summaryFailure = true,
    hold = false;
  env.workspace.request = (name, p) => {
    if (name === "workspace.summary" && summaryFailure) {
      summaryFailure = false;
      return Promise.reject(new Error("合成的长提示".repeat(22)));
    }
    if (name === "sync.status" && hold) return new Promise(() => {});
    return request(name, p);
  };
  await boot();
  await click("关闭提示");
  await click("设置");
  hold = true;
  await tapText("多设备同步");
  await close();
  hold = false;
  await close();
  await env.workspace.request("sync.configure", {
    config: {
      enabled: true,
      backend: "webdav",
      endpoint: "https://store.invalid/dav",
      username: "test",
      password: "local",
      passphrase: "local-fixture",
      prefix: "workspace",
    },
  });
  env.native.fetch = async () => {
    throw new Error("offline fixture");
  };
  await act(() => put("class", { name: "同步测试班" }));
  await click("查看作业登记");
  await click("立即同步");
  await find("同步未完成，本机记录已保留");
});

it("reloads a stale template editor only when the teacher asks", async () => {
  const { templateWrite, defaultOrganizeTemplates, templateEntityId } =
    await import("@classmemo/shared");
  const initial = defaultOrganizeTemplates();
  const seed = templateWrite(initial, null);
  await env.workspace.request(seed.method, seed.params);
  await boot();
  await click("设置");
  await tapText("模型与语音");
  await click("AI 整理模板");
  await click("编辑启用模板");
  field("整理要求", "合成模板编辑");
  const row = await env.workspace.request("entity.get", {
    id: templateEntityId,
  });
  const changed = {
    ...initial,
    templates: initial.templates.map((t) =>
      t.id === initial.activeId ? { ...t, body: "另一次保存" } : t,
    ),
  };
  const external = templateWrite(changed, row);
  await act(() => env.workspace.request(external.method, external.params));
  await click("保存模板");
  await click("重新载入编辑");
  expect(screen.getByLabelText("整理要求").value).toBe("另一次保存");
});


it("retains the student search, page and scroll host across tabs without rereading unchanged lists", async () => {
  const group = await put("class", { name: "保留进度班" });
  for (let n = 1; n <= 30; n++) await put("student", { name: "卢同学" + n, classIds: [group.id] });
  const requests = vi.spyOn(env.workspace, "request");
  const listReads = kind => requests.mock.calls.filter(([method, params]) => method === "entity.list" && params?.kind === kind).length;
  await boot();
  expect(listReads("student")).toBe(0);
  expect(listReads("question")).toBe(0);
  await click("学生", "tab");
  field("搜索姓名、学号或别名", "卢");
  await waitFor(() => expect(requests.mock.calls.some(([method, p]) => method === "entity.list" && p?.query === "卢")).toBe(true));
  await click("下一页");
  await find("第 2 页，共 2 页");
  await waitFor(() => expect(requests.mock.calls.some(([method, p]) => method === "entity.list" && p?.query === "卢" && p?.offset === 25)).toBe(true));
  const input = screen.getByRole("textbox", { name: "搜索姓名、学号或别名" });
  const list = screen.getByRole("button", { name: "下拉刷新" }).parentElement;
  list.scrollTop = 187;
  const before = listReads("student");
  await click("题库", "tab");
  await find("题库还是空的");
  expect(screen.queryByRole("textbox", { name: "搜索姓名、学号或别名" })).toBeNull();
  await click("学生", "tab");
  expect(screen.getByRole("textbox", { name: "搜索姓名、学号或别名" })).toBe(input);
  expect(input.value).toBe("卢");
  await find("第 2 页，共 2 页");
  expect(screen.getByRole("button", { name: "下拉刷新" }).parentElement.scrollTop).toBe(187);
  expect(listReads("student")).toBe(before);
  await click("下拉刷新");
  await waitFor(() => expect(listReads("student")).toBe(before + 1));
});


it("pauses hidden lists, refreshes changes on return and never exposes another class while its query is pending", async () => {
  const a = await put("class", { name: "春班" });
  const b = await put("class", { name: "秋班" });
  await put("student", { name: "春班学生", classIds: [a.id] });
  await put("student", { name: "秋班学生", classIds: [b.id] });
  const request = env.workspace.request;
  const reads = vi.spyOn(env.workspace, "request");
  const count = kind => reads.mock.calls.filter(([method, params]) => method === "entity.list" && params?.kind === kind).length;
  await boot();
  await click("切换班级，当前全部班级");
  await tapText("春班");
  await click("学生", "tab");
  await find("春班学生");
  await click("题库", "tab");
  await find("题库还是空的");
  const before = count("student");
  const questions = count("question");
  await act(async () => { await put("student", { name: "新转入的学生", classIds: [a.id] }); });
  // Wait for the entity change to reach the active list, not a guessed debounce delay.
  await waitFor(() => expect(count("question")).toBeGreaterThan(questions));
  expect(count("student")).toBe(before);
  await click("学生", "tab");
  await find("新转入的学生");
  expect(count("student")).toBe(before + 1);
  await click("工作台", "tab");
  await click("切换班级，当前春班");
  await tapText("秋班");
  let resume;
  reads.mockImplementation(async (method, params) => {
    if (method === "entity.list" && params?.kind === "student" && params.classId === b.id)
      await new Promise(resolve => { resume = resolve; });
    return request(method, params);
  });
  await click("学生", "tab");
  await waitFor(() => expect(resume).toBeTypeOf("function"));
  expect(screen.queryByText((_, node) => visibleLabel("春班学生", node))).toBeNull();
  expect(screen.queryByText((_, node) => visibleLabel("新转入的学生", node))).toBeNull();
  await act(async () => resume());
  await find("秋班学生");
});


it("does not issue new list queries when revisiting all four unchanged tabs", async () => {
  const reads = vi.spyOn(env.workspace, "request");
  await boot();
  const cycle = async () => {
    await click("记录", "tab");
    await find("课堂记录");
    await click("题库", "tab");
    await find("题库还是空的");
    await click("学生", "tab");
    await find("从你的第一个班级开始");
    await click("工作台", "tab");
    await find("今日工作台");
  };
  await cycle();
  const before = reads.mock.calls.length;
  await cycle();
  await cycle();
  const rereads = reads.mock.calls.slice(before).filter(([method]) => method === "entity.list").map(([, params]) => params.kind);
  expect(rereads).toEqual([]);
});

it("saves an album image as a classroom record for the selected class and leaves the question bank alone", async () => {
  const group = await put("class", {name: "七年级二班"});
  const uri = join(env.dir, "assignment-list.png");
  await writeFile(uri, Buffer.from("classroom-photo-fixture"));
  await boot();
  await click("切换班级，当前全部班级");
  await tapText("七年级二班");
  await click("照片记录");
  await click("从相册选一张");
  expect(await all("record")).toHaveLength(0);
  picker.photo.mockResolvedValueOnce({canceled: false, assets: [{uri, fileName: "作业登记表.png", mimeType: "image/png"}]});
  await click("从相册选一张");
  await waitFor(async () => expect(await all("record")).toHaveLength(1));
  const [photo] = await all("record");
  expect(photo.data).toMatchObject({classId: group.id, attachmentKind: "photo", status: "draft", title: "作业登记表.png"});
  expect(photo.data.attachmentId).toBeTruthy();
  expect(await all("question")).toHaveLength(0);
  await find("作业登记表.png");
});

it("lets the teacher retry the same photo after a failed save without asking for it again", async () => {
  const uri = join(env.dir, "25.png");
  await writeFile(uri, Buffer.from("board-photo-fixture"));
  const imports = vi.spyOn(env.workspace, "importAttachment").mockRejectedValueOnce(new Error("保存失败"));
  picker.photo.mockResolvedValueOnce({canceled: false, assets: [{uri, fileName: "25.png", mimeType: "image/png"}]});
  await boot();
  await click("照片记录");
  await click("从相册选一张");
  await find("保存失败");
  await click("取消");
  await click("继续保存");
  await click("重试保存照片");
  await waitFor(async () => expect(await all("record")).toHaveLength(1));
  const [saved] = await all("record");
  expect(saved.data.title).toBe("课堂照片");
  expect(imports.mock.calls[0][3]).toBe(imports.mock.calls[1][3]);
  expect(imports.mock.calls[1][1]).toBe("25.png");
});

it("shows due and overdue tasks before more recently edited future and unscheduled tasks", async () => {
  const day = new Date();
  const today = [day.getFullYear(), String(day.getMonth()+1).padStart(2,"0"), String(day.getDate()).padStart(2,"0")].join("-");
  await put("todo", {content: "昨天应反馈", dueAt: "2000-01-01", done: false});
  await put("todo", {content: "今天发回练习册", dueAt: today, done: false});
  for (let i = 0; i < 7; i++) await put("todo", {content: "以后再跟进 " + i, done: false, ...(i % 2 && {dueAt: "2099-12-31"})});
  await boot();
  await find("今天发回练习册");
  await find("昨天应反馈");
  expect(screen.queryByText(/^以后再跟进/)).toBeNull();
  await click("全部待办");
  await find("以后再跟进 6");
  const rows = screen.getAllByRole("checkbox").map(el => el.getAttribute("aria-label"));
  expect(rows.slice(0,2)).toEqual(["昨天应反馈", "今天发回练习册"]);
});

it("resets a no-result search in place on every searchable list and retains the selected class", async () => {
  const group = await put("class", {name: "初一班"});
  await put("student", {name: "何同学",classIds:[group.id]});
  await put("record", {title:"今日口算", text:"", status:"draft",source:"text",classId:group.id});
  await put("lesson", {title:"代数复习",date:"2026-12-03",status:"planned",classId:group.id});
  await boot();
  await click("切换班级，当前全部班级");
  field("搜索班级名称", "未匹配");
  await click("显示全部班级");
  await tapText("初一班");
  await click("全部课程");
  field("搜索课程", "未匹配");
  await click("显示全部课程");
  await find("代数复习");
  await close();
  await click("记录","tab");
  await click("筛选记录");
  await click("已归档","tab");
  field("搜索记录标题或内容","未匹配");
  await click("显示全部记录");
  await find("今日口算");
  await click("学生","tab");
  field("搜索姓名、学号或别名","未匹配");
  await click("显示全部学生");
  await tapText("何同学");
  field("观察标签", "未匹配");
  await click("显示全部观察");
  await find("还没有课堂观察");
  await close();
  await click("题库","tab");
  await click("已校对","tab");
  field("搜索题干、学科或知识点","未匹配");
  await click("显示全部题目");
  await find("题库还是空的");
  await click("工作台","tab");
  expect(screen.getByRole("button",{name:"切换班级，当前初一班"})).toBeTruthy();
});

it("can inspect the device version and the local-only sync state directly from the header", async () => {
  await boot();
  await click(/^查看同步状态/);
  await waitFor(() => expect(screen.getByRole("button", {name:"立即同步"}).disabled).toBe(true));
  await close();
  await click("设置");
  await click("数据与版本");
  await find("数据与备份");
  await close();
  await close();
  await find("今日工作台");
});

it("recovers staged photos after a read failure, opens each received image and dismisses later notices", async () => {
  const p = {id:"share-qa-paper", name:"合成样张.png", mimeType:"image/png", uri:join(env.dir,"纸.png")};
  await writeFile(p.uri,"fixture");
  photoQueue.list.mockRejectedValueOnce(Error("temporarily unavailable")).mockResolvedValueOnce([p,{...p,id:"share-qa-sign",name:"登记样张.png"}]);
  await boot();
  await find("暂时无法读取待保存的照片，请重试。");
  await click("重试");
  await click("查看");
  await find("刚收下的照片");
  await click("登记样张.png");
  await find("记录详情");
  await close();
  await close();
  await find("今日工作台");
  cleanup();
  photoQueue.list.mockResolvedValueOnce([{...p,id:"share-qa-dismiss"}]);
  await boot();
  await click("收起照片提示");
  expect(screen.queryByRole("button",{name:"收起照片提示"})).toBeNull();
});

it("closes photo capture on background tap or system back and can discard an undelivered photograph", async () => {
  await boot();
  await click("照片记录");
  const backdrop = screen.getAllByRole("dialog").at(-1).querySelector("button");
  expect(backdrop.textContent).toBe("");
  fireEvent.click(backdrop);
  expect(screen.queryByText("添加照片到课堂记录")).toBeNull();
  await click("照片记录");
  fireEvent.keyDown(screen.getAllByRole("dialog")[0], {key: "Escape"});
  expect(screen.queryByText("添加照片到课堂记录")).toBeNull();
  const pickerApi = await import("expo-image-picker");
  const {Linking} = await import("./native-controls");
  const openSettings = vi.spyOn(Linking, "openSettings").mockResolvedValue();
  pickerApi.getCameraPermissionsAsync.mockResolvedValueOnce({granted:false, canAskAgain:false});
  await click("照片记录");
  await click("拍一张");
  await click("去设置开启相机");
  expect(openSettings).toHaveBeenCalledOnce();
  picker.photo.mockResolvedValueOnce({canceled:false, assets:[{uri:join(env.dir,"lost.jpg"),fileName:"合成.jpg"}]});
  await click("从相册选一张");
  await find("重试保存照片");
  await click("取消");
  await click("放弃这次记录");
  expect(await all("record")).toHaveLength(0);
  openSettings.mockRestore();
});

it("opens lesson creation from the lesson list and custom observation templates from settings", async () => {
  await boot();
  await click("全部课程");
  await click("安排课程");
  await find("课程标题");
  await close();
  await close();
  await click("设置");
  await click("AI 整理模板");
  await find("新建模板");
  await close();
});

it("can retry a failed manual sync in place while preserving the local record", async () => {
  await put("record",{title:"合成随手记", text:"",source:"text",status:"draft"});
  const offline = vi.fn(async () => {throw Error("学校网络暂不可用");});
  env.native.fetch = offline;
  await env.workspace.request("sync.configure", {config:{backend:"webdav",enabled:true,endpoint:"https://example.invalid/fixture",prefix:"mobile-qa"}});
  await boot();
  await click(/^查看同步状态/);
  await click("立即同步");
  await waitFor(() => expect(offline).toHaveBeenCalled());
  await waitFor(() => expect(screen.getByRole("button", {name:"立即同步"}).disabled).toBe(false));
  const previous = offline.mock.calls.length;
  await click("立即同步");
  await waitFor(() => expect(offline.mock.calls.length).toBeGreaterThan(previous));
  expect((await all("record"))[0].data.title).toBe("合成随手记");
});

it("scrolls the quick note action row into view only when the iOS keyboard overlaps it", async () => {
  const {Keyboard, Platform} = await import("./native-controls");
  const os = Platform.OS;
  Platform.OS = "ios";
  const listeners = new Map();
  const keyboard = vi.spyOn(Keyboard, "addListener").mockImplementation((name, callback) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(callback);
    return {remove: () => listeners.get(name).delete(callback)};
  });
  const measure = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
    return this.dataset.nativeLayout ? {x:0,y:120,top:120,left:0,height:400,width:375}
      : {x:0,y:50,top:50,left:0,height:720,width:375};
  });
  try {
    await boot();
    const card = document.querySelector('[data-native-layout="true"]');
    const viewport = card.parentElement;
    const present = y => act(() => listeners.get("keyboardDidShow").forEach(callback => callback({endCoordinates:{screenY:y}})));
    present(700);
    expect(viewport.scrollTop).toBe(0);
    present(480);
    expect(viewport.scrollTop).toBeGreaterThan(0);
  } finally {
    Platform.OS=os;
    keyboard.mockRestore();
    measure.mockRestore();
  }
});
