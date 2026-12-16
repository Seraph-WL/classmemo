import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { WORKBENCH_NAMESPACE, type TeacherCollaborationRequest, type TeacherCollaborationResult, type TeacherInboxItem, type TeacherMembership } from "@classmemo/shared";
import { CollaborationInbox, ShareObservationDialog } from "./TeacherCollaboration";

const cls = { id: "c", data: { name: "初一三班" } };
vi.mock("../app-context", () => ({
  useApp: () => ({ classes: [cls], selectedClassId: "c", refresh: vi.fn(), toast: vi.fn(), revision: 0, confirm: async () => true }),
}));
const membership: TeacherMembership = {
  id: "pair", localClassId: "c", classId: "other-c", className: "初一三班", teacherName: "陈燕", homeroomName: "张敏",
  subject: "数学", term: "第一学期", expiresAt: "2027-01-20", status: "active",
};
const item: TeacherInboxItem = {
  id: "i1", classId: "c", studentId: "s1", studentName: "小文", studentNo: "37", date: "2026-11-29", text: "解释了第二种解法",
  teacherName: "陈燕", homeroomName: "张敏", subject: "数学", term: "第一学期", receivedAt: "2026-11-30T01:00:00Z",
  followUp: true, note: "下周再观察一次", status: "delivered", reply: "",
};
const empty: TeacherCollaborationResult = { members: [], memberships: [], outbox: [], items: [] };
function setup(callback: (q: TeacherCollaborationRequest) => TeacherCollaborationResult) {
  const teacherCollaboration = vi.fn(async (q: TeacherCollaborationRequest) => callback(q));
  const saved = { kind: "event", id: "event-1", data: { classId: "c", studentId: "s1", summary: "解释了第二种解法：家庭私事",
    upstream: { namespace: WORKBENCH_NAMESPACE, collection: "records", value: { source: "classmemo-praise", reason: item.text, detail: "家庭私事" } } } };
  vi.stubGlobal("classmemo", { teacherCollaboration, request: async () => saved });
  return teacherCollaboration;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("confirms the actual scoped recipient and sends only the preview token plus the teacher's request", async () => {
  const state = { ...empty, memberships: [membership, { ...membership, id: "wrong", localClassId: "different", homeroomName: "其他老师" }] };
  const preview = { ...membership, ...item, membershipId: "pair", eventId: "event-1", className: "初一三班", token: "token" };
  const call = setup(q => q.op === "preview" ? { ...state, preview } : state);
  render(<ShareObservationDialog sourceId="event-1" onClose={() => {}} />);
  expect(await screen.findByText(item.text)).toBeTruthy();
  expect(screen.queryByText(/家庭私事|其他老师/)).toBeNull();
  expect(screen.getByLabelText("分享目的")).toHaveProperty("value", "info");
  fireEvent.change(screen.getByLabelText("分享目的"), { target: { value: "follow" } });
  fireEvent.change(screen.getByLabelText("希望班主任跟进什么（选填）"), { target: { value: "  下周再观察一次  " } });
  fireEvent.click(screen.getByRole("button", { name: "确认发送给 张敏" }));
  await waitFor(() => expect(call).toHaveBeenCalledWith({ op: "send", token: "token", followUp: true, note: "下周再观察一次" }));
  expect(JSON.stringify(call.mock.calls)).not.toContain("家庭私事");
});

it("reopens the original observation with the recipient's reply and suppresses repeat sending", async () => {
  setup(() => ({ ...empty, memberships: [membership], outbox: [{ ...item, membershipId: membership.id, eventId: "event-1", status: "replied", reply: "今天已当面表扬", reason: "" }] }));
  render(<ShareObservationDialog sourceId="event-1" onClose={() => {}} />);
  await screen.findByText("今天已当面表扬");
  expect(screen.getByText("发给 张敏")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /确认发送给/ })).toBeNull();
});

it("keeps classmates separate and does not complete an observation when opened or converted to an undated todo", async () => {
  let current = { ...item };
  const call = setup(q => {
    if (q.op === "todo") current = { ...current, status: "followup" };
    if (q.op === "reply") current = { ...current, status: "replied", reply: q.text };
    return { ...empty, items: [current, { ...current, id: "i2", studentId: "s2", text: "同名学生的材料" }] };
  });
  render(<CollaborationInbox studentId="s1" />);
  fireEvent.click(await screen.findByRole("button", { name: /解释了第二种解法/ }));
  expect(screen.queryByText(/同名学生的材料/)).toBeNull();
  expect(call.mock.calls.map(([q]) => q.op)).toEqual(["state"]);
  fireEvent.click(screen.getByRole("button", { name: "转为待办" }));
  await screen.findByText(/已加入「待办与跟进」/);
  expect(call).toHaveBeenCalledWith({ op: "todo", classId: "c", itemId: "i1" });
  expect(screen.queryByRole("button", { name: "转为待办" })).toBeNull();
  fireEvent.change(screen.getByLabelText("回复任课老师"), { target: { value: "已经表扬" } });
  fireEvent.click(screen.getByRole("button", { name: "提交反馈" }));
  await screen.findByText("已经表扬");
  expect(call).toHaveBeenCalledWith({ op: "reply", classId: "c", itemId: "i1", text: "已经表扬" });
  fireEvent.click(screen.getByRole("button", { name: "关闭面板" }));
  expect(screen.queryByRole("button", { name: /解释了第二种解法/ })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "已处理" }));
  await screen.findByRole("button", { name: /解释了第二种解法/ });
});

it("separates observations to package from saved files waiting for a receipt and opens pending items first", async () => {
  const row = { ...item, membershipId: membership.id, eventId: "event-1", reason: "" };
  setup(() => ({ ...empty, memberships: [membership], outbox: [
    { ...row, status: "delivered" },
    { ...row, id: "sent", eventId: "event-2", status: "queued", packageSaved: true },
    { ...row, id: "new", eventId: "event-3", status: "queued" },
  ] }));
  render(<CollaborationInbox allClasses collapsible />);
  const guide = within(await screen.findByRole("region", { name: "离线协作包" }));
  expect(guide.getByText("收发协作包").closest("li")?.getAttribute("aria-current")).toBe("step");
  fireEvent.click(guide.getByRole("button", { name: "1 条观察待打包 · 1 条待回执" }));
  expect(screen.getByRole("tab", { name: "已发送" }).getAttribute("aria-selected")).toBe("true");
  const rows = screen.getAllByRole("button", { name: /小文/ });
  expect(rows).toHaveLength(3);
  expect(rows[0].textContent).toContain("待发送");
  expect(rows[1].textContent).toContain("已导出，待回执");
});

it("binds a private invitation to the chosen local class", async () => {
  let state = empty;
  const call = setup(q => { if (q.op === "inspect") return { ...empty, invitationScope: membership }; if (q.op === "join") state = { ...empty, memberships: [membership] }; return state; });
  render(<CollaborationInbox />);
  fireEvent.click(await screen.findByRole("button", { name: "管理连接" }));
  const dialog = within(screen.getByRole("dialog", { name: "教师协作连接" }));
  fireEvent.click(dialog.getByRole("tab", { name: "使用邀请" }));
  fireEvent.change(dialog.getByLabelText("一次性邀请码"), { target: { value: " TEST-PRIVATE " } });
  fireEvent.click(dialog.getByRole("button", { name: "核对邀请" }));
  await dialog.findByText(/对应本地班级 初一三班/);
  expect(call.mock.calls.map(([q]) => q.op)).not.toContain("join");
  fireEvent.click(dialog.getByRole("button", { name: "确认绑定班级" }));
  await dialog.findByText("班主任 张敏");
  expect(call).toHaveBeenCalledWith({ op: "join", code: "TEST-PRIVATE", localClassId: "c" });
  expect(screen.queryByText(/TEST-PRIVATE/)).toBeNull();
});

it("keeps a withdrawn inbox shell in the student history and suppresses the old content and actions", async () => {
  setup(() => ({ ...empty, items: [{ ...item, status: "withdrawn", reply: "旧反馈" }] }));
  render(<CollaborationInbox studentId="s1" />);
  fireEvent.click(await screen.findByRole("tab", { name: "已处理" }));
  fireEvent.click(await screen.findByRole("button", { name: /已作废的课堂观察/ }));
  const dialog = within(await screen.findByRole("dialog", { name: "已作废的课堂观察" }));
  expect(dialog.queryByText(item.text)).toBeNull();
  expect(dialog.queryByText(item.note)).toBeNull();
  expect(dialog.queryByText("旧反馈")).toBeNull();
  expect(dialog.queryByRole("button", { name: "提交反馈" })).toBeNull();
  expect(dialog.queryByRole("button", { name: "转为待办" })).toBeNull();
});
